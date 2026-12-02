"""CC-28 (HU-83, DC-89, DC-97, DC-98): el precio de cada viaje, guardado en COTIZACION_VIAJE y LINEA_COBRO.

- Se cotiza al crear la reserva y al editarla mientras el precio no esté fijo. Sin una tarifa vigente no se
  cotiza: la empresa sigue como antes (el conductor escribe el monto).
- Se fija al confirmar (la reserva pasa a SOLICITADO o nace así), salvo que la regla use km o minutos y la
  empresa haya elegido los reales del viaje (GPS): entonces se fija al finalizar. Si la regla usa km y no hay,
  queda «por calcular» hasta que el despachador los ingrese.
- Un precio fijo no se recalcula aunque cambie la tarifa (RN-22). Una corrección o un ajuste es otra línea.
- Al finalizar se valida el monto contra la política de cobro de la empresa. Un ajuste sobre el tope queda
  pendiente de aprobación; si el despacho no responde en el plazo, el conductor finaliza igual y el ajuste
  queda pendiente para el cierre de caja (DC-98). Todo ajuste lleva motivo y queda auditado (RN-23).
"""

import itertools
import logging
import math
import uuid
from dataclasses import dataclass, replace
from datetime import timedelta

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction
from django.utils import timezone
from PIL import Image, UnidentifiedImageError
from rest_framework.exceptions import ValidationError

from apps.auditoria.models import Entidad
from apps.auditoria.servicios import registrar
from apps.tarifas import calculo, versiones
from apps.tarifas import servicios as tarifas
from apps.tarifas.models import (
    AjusteConductor,
    AplicaRecargo,
    FuenteKm,
    ModoPeajes,
    PoliticaCobro,
    PoliticaPeajes,
)

from .models import (
    AplicadoPor,
    CotizacionViaje,
    EstadoCotizacion,
    EstadoLinea,
    EstadoViaje,
    HistorialEstado,
    LineaCobro,
    OrigenPrecio,
    TipoLinea,
    Viaje,
)

logger = logging.getLogger(__name__)

MINIMO_POSICIONES_GPS = 3
PRECISION_GPS_M = 100
COMPROBANTE_MAX_BYTES = 5 * 1024 * 1024
FORMATOS_COMPROBANTE = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}


class AjustePendiente(Exception):
    """El ajuste del conductor supera el tope: espera la aprobación del despacho (HTTP 409)."""

    def __init__(self, linea: LineaCobro, espera_hasta):
        self.linea = linea
        self.espera_hasta = espera_hasta
        super().__init__("El ajuste espera la aprobación del despacho.")


# --- Cotizar -----------------------------------------------------------------------------------------------


def _metros(km) -> int | None:
    return None if km is None else round(float(km) * 1000)


def _datos(viaje: Viaje, version, *, metros=None, minutos=None) -> calculo.DatosViaje:
    origen_comuna = tarifas.comuna_de(viaje.origen_geo)
    destino_comuna = tarifas.comuna_de(viaje.destino_geo)
    return calculo.DatosViaje(
        momento=viaje.recogida_en,
        origen_comuna=origen_comuna,
        destino_comuna=destino_comuna,
        origen_zonas=tarifas.zonas_de(version, origen_comuna, viaje.origen_geo),
        destino_zonas=tarifas.zonas_de(version, destino_comuna, viaje.destino_geo),
        metros=metros,
        minutos=minutos,
        convenio_id=viaje.convenio_id,
        canal=viaje.canal,
        categoria_id=viaje.categoria_pedida_id,
        pasajeros=viaje.pasajeros,
        maletas=viaje.maletas,
        feriado=tarifas.es_feriado(viaje.empresa_id, timezone.localtime(viaje.recogida_en).date()),
    )


def _politica(version) -> PoliticaCobro:
    return PoliticaCobro.objects.filter(version=version).first() or PoliticaCobro(version=version)


def _guardar(viaje, version, c: calculo.Cotizacion, *, estado: str, fuente: str | None) -> CotizacionViaje:
    politica = _politica(version)
    peajes = PoliticaPeajes.objects.filter(version=version).first()
    ahora = timezone.now()
    cotizacion, _ = CotizacionViaje.objects.update_or_create(
        viaje=viaje,
        defaults={
            "version": version,
            "estado": estado,
            "por_calcular": c.por_calcular,
            "origen": c.origen,
            "referencia_id": c.referencia_id,
            "nombre": c.nombre[:160],
            "nombre_publico": c.nombre_publico[:160],
            "origen_comuna": None,
            "destino_comuna": None,
            "metros": c.metros,
            "minutos": c.minutos,
            "fuente_km": fuente if c.metros is not None or c.minutos is not None else None,
            "base": c.base,
            "recargos": c.recargos,
            "descuento": c.descuento,
            "redondeo": c.redondeo,
            "subtotal": c.subtotal,
            "peajes": c.peajes,
            "total_calculado": c.total,
            "peajes_los_paga": peajes.paga if peajes else "PASAJERO",
            "ajuste_conductor": politica.ajuste_conductor,
            "tope_ajuste": politica.tope_ajuste,
            "espera_aprobacion_min": politica.espera_aprobacion_min,
            "motivos_ajuste": list(politica.motivos_ajuste),
            "calculada_en": ahora,
            "fijada_en": ahora if estado == EstadoCotizacion.FIJA else None,
        },
    )
    cotizacion.lineas.all().delete()  # solo se reemplazan las de un precio que aún no estaba fijo
    LineaCobro.objects.bulk_create(
        LineaCobro(
            cotizacion=cotizacion,
            tipo=linea.tipo,
            concepto=linea.concepto[:160],
            cantidad=linea.cantidad,
            monto=linea.monto,
            aplicado_por=linea.aplicado_por,
            visible_pasajero=linea.visible_pasajero,
        )
        for linea in c.lineas
    )
    Viaje.objects.filter(pk=viaje.pk).update(tarifa=None if c.por_calcular else c.total)
    return cotizacion


def cotizar(
    viaje: Viaje, *, fijar: bool, metros=None, minutos=None, fuente=None, version=None, al_terminar=False
) -> CotizacionViaje | None:
    """Cotiza el viaje con la tarifa vigente (o con `version`, la que vio el conductor, al finalizar).
    `fijar`: la reserva está confirmada. `al_terminar`: el viaje termina, así que ya no se esperan los km del
    GPS (se usan los del despachador si los hay). Un precio ya fijo no se toca. Devuelve None si la empresa no
    tiene tarifa vigente."""
    actual = CotizacionViaje.objects.filter(viaje=viaje).first()
    if actual is not None and actual.estado == EstadoCotizacion.FIJA:
        return actual
    version = version or versiones.vigente(viaje.empresa_id)
    if version is None:
        return None
    if metros is None and minutos is None:
        metros, minutos, fuente = _metros(viaje.km_estimados), viaje.minutos_estimados, FuenteKm.DESPACHADOR
    datos = _datos(viaje, version, metros=metros, minutos=minutos)
    tarifa = tarifas.cargar(version)
    c = calculo.cotizar(datos, tarifa)
    if c.por_calcular:
        estado = EstadoCotizacion.POR_CALCULAR
    else:
        usa_km = calculo.cotizar(replace(datos, metros=None, minutos=None), tarifa).por_calcular is not None
        espera_gps = (
            usa_km
            and not al_terminar
            and _politica(version).fuente_km == FuenteKm.GPS
            and fuente != FuenteKm.GPS
        )
        estado = EstadoCotizacion.FIJA if fijar and not espera_gps else EstadoCotizacion.ESTIMADA
    cotizacion = _guardar(viaje, version, c, estado=estado, fuente=fuente)
    tarifa_publica = ""
    if estado != EstadoCotizacion.FIJA and _politica(version).fuente_km == FuenteKm.GPS:
        tarifa_publica = _tarifa_publica(datos, tarifa)
    CotizacionViaje.objects.filter(pk=cotizacion.pk).update(
        origen_comuna=datos.origen_comuna, destino_comuna=datos.destino_comuna, tarifa_publica=tarifa_publica
    )
    cotizacion.tarifa_publica = tarifa_publica
    return cotizacion


def _tarifa_publica(datos: calculo.DatosViaje, tarifa: calculo.Tarifa) -> str:
    """DC-103: con km del GPS, la regla que se aplicará, en palabras. Vacío si la elección depende de los km
    (entonces el pasajero ve «Precio por confirmar»)."""
    from .precio_pasajero import formula_publica

    try:
        fuente = calculo.elegir(tarifa, replace(datos, metros=None, minutos=None))
    except calculo.SinDatos:
        return ""
    return formula_publica(fuente) if isinstance(fuente, calculo.Regla) else ""


def cotizar_sin_fallar(viaje: Viaje, *, fijar: bool) -> None:
    """Para crear, confirmar y editar reservas: si la cotización falla, la reserva sigue y queda en el log."""
    try:
        with transaction.atomic():
            cotizar(viaje, fijar=fijar)
    except Exception:  # la reserva no puede caerse por un error del cálculo
        logger.exception("No se pudo cotizar el viaje %s.", viaje.pk)


# --- Km y minutos reales -----------------------------------------------------------------------------------


def _haversine(a, b) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (a.y, a.x, b.y, b.x))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6_371_000 * math.asin(math.sqrt(h))


def km_reales(viaje: Viaje, ahora=None) -> tuple[int, int] | None:
    """(metros, minutos) del recorrido con el pasajero a bordo, o None si el GPS no alcanza."""
    from apps.flota.models import PosicionGps

    a_bordo = (
        HistorialEstado.objects.filter(viaje=viaje, estado_nuevo=EstadoViaje.PASAJERO_A_BORDO)
        .order_by("-creado_en")
        .values_list("creado_en", flat=True)
        .first()
    )
    if a_bordo is None:
        return None
    puntos = list(
        PosicionGps.objects.filter(viaje=viaje, registrada_en__gte=a_bordo, precision_m__lte=PRECISION_GPS_M)
        .order_by("registrada_en")
        .values_list("punto", flat=True)
    )
    if len(puntos) < MINIMO_POSICIONES_GPS:
        return None
    metros = int(sum(_haversine(a, b) for a, b in itertools.pairwise(puntos)))
    minutos = max(1, round(((ahora or timezone.now()) - a_bordo).total_seconds() / 60))
    return metros, minutos


# --- Cobrar al finalizar -----------------------------------------------------------------------------------


@dataclass
class Extra:
    recargo_id: int
    cantidad: int | None = None
    monto: int | None = None


def _ajustes_aplicados(cotizacion) -> int:
    return sum(
        cotizacion.lineas.filter(tipo=TipoLinea.AJUSTE, estado=EstadoLinea.APLICADO).values_list(
            "monto", flat=True
        )
    )


def _cobro_esperado(cotizacion) -> int:
    """Total más los recargos y peajes del conductor (que suman) y los ajustes aplicados."""
    suma = cotizacion.total_calculado + _ajustes_aplicados(cotizacion)
    for linea in cotizacion.lineas.filter(aplicado_por=AplicadoPor.CONDUCTOR, estado=EstadoLinea.APLICADO):
        if linea.tipo == TipoLinea.RECARGO or (
            linea.tipo == TipoLinea.PEAJE and cotizacion.peajes_los_paga == "PASAJERO"
        ):
            suma += linea.monto
    return suma


def _validar_comprobante(viaje, ruta: str | None) -> str | None:
    if ruta and not ruta.startswith(f"comprobantes/{viaje.empresa_id}/{viaje.pk}/"):
        raise ValidationError({"comprobante": ["El comprobante no es de este viaje."]})
    return ruta


def _extras_del_conductor(viaje, cotizacion, extras: list[Extra], peajes_reales, comprobante) -> None:
    """Recargos del conductor (con su monto definido) y peajes de costo real, una sola vez por viaje."""
    if cotizacion.lineas.filter(aplicado_por=AplicadoPor.CONDUCTOR).exclude(tipo=TipoLinea.AJUSTE).exists():
        return
    tarifa = tarifas.cargar(cotizacion.version)
    for extra in extras:
        recargo = tarifa.recargos.get(extra.recargo_id)
        if recargo is None or not recargo.activo or recargo.aplica != AplicaRecargo.CONDUCTOR:
            raise ValidationError({"recargos": ["Ese recargo no lo puede aplicar el conductor."]})
        if recargo.tipo == "COSTO_REAL":
            monto, cantidad = extra.monto or 0, 1
        elif recargo.tipo in ("POR_UNIDAD", "POR_MINUTO"):
            cantidad = extra.cantidad or 0
            monto = cantidad * recargo.valor
        else:
            monto, cantidad = recargo.valor, 1
        if recargo.tope is not None:
            monto = min(monto, recargo.tope)
        if monto > 0:
            LineaCobro.objects.create(
                cotizacion=cotizacion,
                tipo=TipoLinea.RECARGO,
                concepto=recargo.nombre,
                cantidad=cantidad,
                monto=monto,
                aplicado_por=AplicadoPor.CONDUCTOR,
                visible_pasajero=recargo.visible_pasajero,
                comprobante=comprobante,
            )
    if peajes_reales:
        politica = PoliticaPeajes.objects.filter(version=cotizacion.version).first()
        if politica is None or politica.modo != ModoPeajes.COSTO_REAL:
            raise ValidationError({"peajes_reales": ["La empresa no cobra los peajes por su costo real."]})
        if politica.requiere_comprobante and not comprobante:
            raise ValidationError({"comprobante": ["Agrega la foto del comprobante de los peajes."]})
        sobre_tope = politica.tope_sin_aprobacion is not None and peajes_reales > politica.tope_sin_aprobacion
        LineaCobro.objects.create(
            cotizacion=cotizacion,
            tipo=TipoLinea.PEAJE,
            concepto="Peajes pagados",
            monto=peajes_reales,
            aplicado_por=AplicadoPor.CONDUCTOR,
            comprobante=comprobante,
            estado=EstadoLinea.PENDIENTE_APROBACION if sobre_tope else EstadoLinea.APLICADO,
        )


def fijar_al_terminar(viaje, cotizacion: CotizacionViaje) -> CotizacionViaje | None:
    """Fija el precio al terminar: con los km del GPS (si la empresa los usa y alcanzan) o con los del
    despacho. Sin km queda «por calcular»: el monto será el que cobre el conductor y el despacho ingresa
    los km antes del cierre de caja. Lo usan finalizar y «Calcular precio final» de la app (HU-86)."""
    if cotizacion.estado == EstadoCotizacion.FIJA:
        return cotizacion
    politica = _politica(cotizacion.version)
    reales = km_reales(viaje) if politica.fuente_km == FuenteKm.GPS else None
    version = cotizacion.version
    if reales:
        cotizacion = cotizar(
            viaje, fijar=True, metros=reales[0], minutos=reales[1], fuente=FuenteKm.GPS, version=version
        )
    else:
        cotizacion = cotizar(viaje, fijar=True, version=version, al_terminar=True)
    if cotizacion is not None and cotizacion.estado != EstadoCotizacion.FIJA and not cotizacion.por_calcular:
        CotizacionViaje.objects.filter(pk=cotizacion.pk).update(
            estado=EstadoCotizacion.POR_CALCULAR, por_calcular="Faltan los km del viaje."
        )
        cotizacion.refresh_from_db()
    return cotizacion


def del_turno(viaje) -> dict:
    """HU-86 («Mi turno»): lo que debía cobrarse según la tarifa y los ajustes del conductor (aplicados o en
    espera). Sin tarifa o por calcular, `debia` es None."""
    cotizacion = CotizacionViaje.objects.filter(viaje=viaje).first()
    if cotizacion is None:
        return {"debia": None, "ajustes": 0, "ajuste_pendiente": False}
    ajustes = cotizacion.lineas.filter(tipo=TipoLinea.AJUSTE).exclude(estado=EstadoLinea.RECHAZADO)
    return {
        "debia": None if cotizacion.estado == EstadoCotizacion.POR_CALCULAR else cotizacion.total_calculado,
        "ajustes": sum(ajustes.values_list("monto", flat=True)),
        "ajuste_pendiente": ajustes.filter(estado=EstadoLinea.PENDIENTE_APROBACION).exists(),
    }


def al_finalizar(viaje, *, usuario, monto: int, motivo=None, extras=(), peajes_reales=None, comprobante=None):
    """Valida el monto cobrado contra la política. Devuelve el ajuste pendiente que bloquea la finalización
    (sin lanzar: la línea debe quedar guardada) o None si el viaje puede finalizar."""
    cotizacion = CotizacionViaje.objects.select_for_update().filter(viaje=viaje).first()
    comprobante = _validar_comprobante(viaje, comprobante)
    if cotizacion is None:
        return None
    if cotizacion.estado != EstadoCotizacion.FIJA:
        cotizacion = fijar_al_terminar(viaje, cotizacion)
        if cotizacion is None or cotizacion.estado != EstadoCotizacion.FIJA:
            return None
    _extras_del_conductor(viaje, cotizacion, list(extras), peajes_reales, comprobante)
    diferencia = monto - _cobro_esperado(cotizacion)
    if diferencia == 0:
        return None
    politica = cotizacion.ajuste_conductor
    if politica == AjusteConductor.NINGUNO:
        raise ValidationError(
            {"monto": [f"El monto debe ser ${_cobro_esperado(cotizacion):,}".replace(",", ".")]}
        )
    if politica == AjusteConductor.LIBRE:
        _ajuste(cotizacion, diferencia, motivo or "Monto ingresado por el conductor", comprobante, usuario)
        return None
    if motivo not in cotizacion.motivos_ajuste:
        raise ValidationError({"motivo": ["Elige el motivo del cambio de monto."]})
    previo = (
        cotizacion.lineas.filter(tipo=TipoLinea.AJUSTE, aplicado_por=AplicadoPor.CONDUCTOR, monto=diferencia)
        .exclude(estado=EstadoLinea.APLICADO)
        .order_by("-id")
        .first()
    )
    if previo is not None:
        if previo.estado == EstadoLinea.RECHAZADO:
            raise ValidationError(
                {"monto": [f"El despacho rechazó ese ajuste: {previo.motivo_resolucion or 'sin motivo'}."]},
                code="ajuste_rechazado",
            )
        espera = previo.creado_en + timedelta(minutes=cotizacion.espera_aprobacion_min)
        return None if timezone.now() >= espera else (previo, espera)
    # Un monto distinto reemplaza al ajuste que esperaba: no queda uno viejo bloqueando el cierre de caja.
    cotizacion.lineas.filter(
        tipo=TipoLinea.AJUSTE, aplicado_por=AplicadoPor.CONDUCTOR, estado=EstadoLinea.PENDIENTE_APROBACION
    ).update(
        estado=EstadoLinea.RECHAZADO,
        resuelto_en=timezone.now(),
        motivo_resolucion="Reemplazado por otro monto del conductor.",
    )
    pendiente = abs(diferencia) > cotizacion.tope_ajuste
    linea = _ajuste(cotizacion, diferencia, motivo, comprobante, usuario, pendiente=pendiente)
    if pendiente:
        return linea, linea.creado_en + timedelta(minutes=cotizacion.espera_aprobacion_min)
    return None


def _ajuste(cotizacion, monto, motivo, comprobante, usuario, *, pendiente=False, por=AplicadoPor.CONDUCTOR):
    linea = LineaCobro.objects.create(
        cotizacion=cotizacion,
        tipo=TipoLinea.AJUSTE,
        concepto=motivo[:160],
        monto=monto,
        aplicado_por=por,
        motivo=motivo[:200],
        comprobante=comprobante,
        estado=EstadoLinea.PENDIENTE_APROBACION if pendiente else EstadoLinea.APLICADO,
    )
    linea.refresh_from_db(fields=["creado_en"])
    registrar(
        usuario=usuario,
        entidad=Entidad.VIAJE,
        entidad_id=cotizacion.viaje_id,
        accion="AJUSTE_PENDIENTE" if pendiente else "AJUSTE_COBRO",
        motivo=motivo[:200],
        datos_previos={"linea": linea.pk, "monto": monto, "total_calculado": cotizacion.total_calculado},
    )
    return linea


# --- Despacho: ajustes, precio manual, cierre forzado y contingencia ---------------------------------------


def resolver_ajuste(linea: LineaCobro, *, aprobar: bool, usuario, motivo: str | None = None) -> LineaCobro:
    with transaction.atomic():
        linea = LineaCobro.objects.select_for_update().select_related("cotizacion").get(pk=linea.pk)
        if linea.estado != EstadoLinea.PENDIENTE_APROBACION:
            raise ValidationError({"detail": "Ese ajuste ya fue resuelto."}, code="ajuste_resuelto")
        if not aprobar and not (motivo or "").strip():
            raise ValidationError({"motivo": ["Explica por qué se rechaza."]})
        linea.estado = EstadoLinea.APLICADO if aprobar else EstadoLinea.RECHAZADO
        linea.resuelto_por, linea.resuelto_en = usuario, timezone.now()
        linea.motivo_resolucion = (motivo or "").strip() or None
        linea.save(update_fields=["estado", "resuelto_por", "resuelto_en", "motivo_resolucion"])
        registrar(
            usuario=usuario,
            entidad=Entidad.VIAJE,
            entidad_id=linea.cotizacion.viaje_id,
            accion="APROBAR_AJUSTE" if aprobar else "RECHAZAR_AJUSTE",
            motivo=linea.motivo_resolucion,
            datos_previos={"linea": linea.pk, "monto": linea.monto},
        )
        viaje = linea.cotizacion.viaje
        if viaje.conductor_id:
            from .ejecucion import _avisar_a_la_app

            _avisar_a_la_app(viaje)
    return linea


def precio_manual(viaje: Viaje, *, monto: int, motivo: str, usuario) -> CotizacionViaje:
    """DC-93: fija el precio a mano. Si ya estaba fijo, la diferencia queda como corrección (otra línea)."""
    if viaje.estado in (EstadoViaje.FINALIZADO, EstadoViaje.CANCELADO):
        raise ValidationError(
            {"detail": "El viaje ya terminó: su precio no se cambia aquí."}, code="viaje_terminado"
        )
    with transaction.atomic():
        actual = CotizacionViaje.objects.select_for_update().filter(viaje=viaje).first()
        previos = {"total_calculado": actual.total_calculado, "estado": actual.estado} if actual else None
        if actual is not None and actual.estado == EstadoCotizacion.FIJA:
            diferencia = monto - _cobro_esperado(actual)
            if diferencia:
                _ajuste(actual, diferencia, f"Corrección: {motivo}", None, usuario, por=AplicadoPor.DESPACHO)
            cotizacion = actual
        else:
            cotizacion = _manual(viaje, monto, versiones.vigente(viaje.empresa_id))
        registrar(
            usuario=usuario,
            entidad=Entidad.VIAJE,
            entidad_id=viaje.pk,
            accion="PRECIO_MANUAL",
            motivo=motivo[:200],
            datos_previos=previos,
        )
    return cotizacion


def _manual(viaje, monto: int, version) -> CotizacionViaje:
    c = calculo.Cotizacion(
        origen=OrigenPrecio.MANUAL,
        referencia_id=None,
        nombre="Precio manual",
        nombre_publico="Precio acordado",
        lineas=(calculo.Linea("BASE", "Precio manual", monto, aplicado_por=AplicadoPor.DESPACHO),),
        base=monto,
        recargos=0,
        descuento=0,
        redondeo=0,
        subtotal=monto,
        peajes=0,
        total=monto,
    )
    return _guardar(viaje, version, c, estado=EstadoCotizacion.FIJA, fuente=None)


def en_contingencia(viaje: Viaje, monto: int) -> None:
    """HU-32: las reservas de contingencia llevan origen MANUAL con el monto de la hoja (si hay tarifa)."""
    version = versiones.vigente(viaje.empresa_id)
    if version is not None:
        _manual(viaje, monto, version)


def en_cierre_forzado(viaje: Viaje, *, monto: int, motivo: str, usuario) -> None:
    """HU-05: el cierre forzado registra la diferencia contra la tarifa como un ajuste del despacho."""
    cotizacion = CotizacionViaje.objects.filter(viaje=viaje).first()
    if cotizacion is None:
        return
    if cotizacion.estado != EstadoCotizacion.FIJA:
        cotizacion = cotizar(viaje, fijar=True, version=cotizacion.version, al_terminar=True)
        if cotizacion is None or cotizacion.estado != EstadoCotizacion.FIJA:
            return
    diferencia = monto - _cobro_esperado(cotizacion)
    if diferencia:
        _ajuste(cotizacion, diferencia, f"Cierre forzado: {motivo}", None, usuario, por=AplicadoPor.DESPACHO)


# --- Comprobantes ------------------------------------------------------------------------------------------


def guardar_comprobante(viaje: Viaje, archivo) -> str:
    """Foto del comprobante (JPG, PNG o WebP, hasta 5 MB), verificada con Pillow. Devuelve su ruta."""
    if archivo.size > COMPROBANTE_MAX_BYTES:
        raise ValidationError({"archivo": ["La foto pesa más de 5 MB."]})
    contenido = archivo.read()
    try:
        import io

        with Image.open(io.BytesIO(contenido)) as imagen:
            formato = imagen.format
            imagen.verify()
    except (UnidentifiedImageError, OSError, SyntaxError) as error:
        raise ValidationError({"archivo": ["El archivo no es una foto válida."]}) from error
    if formato not in FORMATOS_COMPROBANTE:
        raise ValidationError({"archivo": ["La foto debe ser JPG, PNG o WebP."]})
    ruta = f"comprobantes/{viaje.empresa_id}/{viaje.pk}/{uuid.uuid4().hex}.{FORMATOS_COMPROBANTE[formato]}"
    return default_storage.save(ruta, ContentFile(contenido))


# --- Para la app del conductor -----------------------------------------------------------------------------


def para_la_app(viaje: Viaje) -> dict | None:
    """El cobro como lo ve el conductor: total, origen del precio, desglose visible y su política."""
    cotizacion = CotizacionViaje.objects.filter(viaje=viaje).select_related("version").first()
    if cotizacion is None:
        return None
    lineas = list(cotizacion.lineas.all())
    pendiente = next(
        (
            linea
            for linea in reversed(lineas)
            if linea.tipo == TipoLinea.AJUSTE
            and linea.aplicado_por == AplicadoPor.CONDUCTOR
            and linea.estado != EstadoLinea.APLICADO
        ),
        None,
    )
    recargos, peajes = [], None
    if cotizacion.version is not None:
        tarifa = tarifas.cargar(cotizacion.version)
        recargos = [
            {"id": r.id, "nombre": r.nombre, "tipo": r.tipo, "valor": r.valor}
            for r in tarifa.recargos.values()
            if r.activo and r.aplica == AplicaRecargo.CONDUCTOR
        ]
        politica = PoliticaPeajes.objects.filter(version=cotizacion.version).first()
        if politica is not None:
            peajes = {
                "modo": politica.modo,
                "paga": politica.paga,
                "requiere_comprobante": politica.requiere_comprobante,
            }
    return {
        "estado": cotizacion.estado,
        "origen": cotizacion.origen,
        "nombre": cotizacion.nombre,
        "fuente_km": cotizacion.fuente_km,
        "por_calcular": cotizacion.por_calcular,
        # HU-86: con los km del GPS el precio se fija al llegar («Calcular precio final»).
        "al_terminar": cotizacion.estado != EstadoCotizacion.FIJA
        and cotizacion.version is not None
        and _politica(cotizacion.version).fuente_km == FuenteKm.GPS,
        "tarifa": cotizacion.tarifa_publica or None,
        "total": cotizacion.total_calculado,
        "cobro_esperado": _cobro_esperado(cotizacion),
        "lineas": [
            {"tipo": linea.tipo, "concepto": linea.concepto, "monto": linea.monto, "estado": linea.estado}
            for linea in lineas
            if linea.visible_pasajero
        ],
        "ajuste_conductor": cotizacion.ajuste_conductor,
        "tope_ajuste": cotizacion.tope_ajuste,
        "motivos_ajuste": cotizacion.motivos_ajuste,
        "recargos_conductor": recargos,
        "peajes": peajes,
        "ajuste_pendiente": None
        if pendiente is None
        else {
            "linea": pendiente.pk,
            "monto": pendiente.monto,
            "estado": pendiente.estado,
            "motivo_resolucion": pendiente.motivo_resolucion,
            # En ISO: también va por el WebSocket de la asignación.
            "espera_hasta": (
                pendiente.creado_en + timedelta(minutes=cotizacion.espera_aprobacion_min)
            ).isoformat(),
        },
    }
