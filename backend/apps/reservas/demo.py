"""Datos sintéticos de reservas para datos_demo: pasajeros, convenios, turnos, cobros y viajes en todos los
estados. Los cambios de estado pasan por la máquina de estados, así el historial es coherente."""

import math
from datetime import datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.contrib.gis.geos import Point
from django.db.models import Q
from django.utils import timezone

from apps.aeropuerto.demo import asegurar_vuelos_demo_vigentes
from apps.auditoria import servicios as auditoria
from apps.auditoria.models import Auditoria, Entidad
from apps.comun.validadores import digito_verificador
from apps.convenios.models import Convenio, EstadoConvenio
from apps.convenios.servicios import normalizar_clave
from apps.cuentas.models import Rol, Usuario
from apps.flota import turnos as servicio_turnos
from apps.flota.models import CierreCaja, Conductor, MotivoTerminoTurno, Turno
from apps.integraciones.geocodificador import (
    Coordenadas,
    GeocodificadorDesarrollo,
    _normalizar,
)
from apps.integraciones.geocodificador import (
    Zona as ZonaGeo,
)
from apps.tarifas import versiones

from . import contingencia, cotizacion, estados, servicios
from .models import (
    Actor,
    Canal,
    CuentaPasajero,
    EstadoViaje,
    MetodoPago,
    OrigenCancelacion,
    PagoViaje,
    Pasajero,
    Sentido,
    Viaje,
)

E = EstadoViaje

AEROPUERTO = "Aeropuerto Arturo Merino Benítez, Pudahuel"
COORDENADAS_DEMO = {
    AEROPUERTO: Coordenadas(-33.3930, -70.7858),
    "Av. Providencia 1234, Providencia": Coordenadas(-33.4255, -70.6140),
    "Av. Apoquindo 4500, Las Condes": Coordenadas(-33.4106, -70.5778),
    "Av. Apoquindo 3000, Las Condes": Coordenadas(-33.4106, -70.5778),
    "Av. Vicuña Mackenna 3000, Ñuñoa": Coordenadas(-33.4569, -70.5975),
    "Plaza de Armas, Santiago": Coordenadas(-33.4372, -70.6506),
    "Av. La Dehesa 1500, Lo Barnechea": Coordenadas(-33.3500, -70.5150),
    "Av. Kennedy 9001, Vitacura": Coordenadas(-33.3850, -70.5750),
    "Av. Larraín 6500, La Reina": Coordenadas(-33.4480, -70.5450),
    "Gran Av. José Miguel Carrera 4800, San Miguel": Coordenadas(-33.4970, -70.6520),
    "Av. Vicuña Mackenna Poniente 7110, La Florida": Coordenadas(-33.5195, -70.5985),
    "Av. Pajaritos 3195, Maipú": Coordenadas(-33.5103, -70.7572),
}
COORDENADAS_DEMO_NORMALIZADO = {_normalizar(k): v for k, v in COORDENADAS_DEMO.items()}

DIRECCIONES = [
    "Av. Providencia 1234, Providencia",
    "Av. Apoquindo 4500, Las Condes",
    "Gran Av. José Miguel Carrera 4800, San Miguel",
    "Plaza de Armas, Santiago",
    "Av. La Dehesa 1500, Lo Barnechea",
    "Av. Vicuña Mackenna Poniente 7110, La Florida",
    "Av. Larraín 6500, La Reina",
    "Av. Pajaritos 3195, Maipú",
]


class GeocodificadorDemo(GeocodificadorDesarrollo):
    """Coordenadas reales dentro de polígonos BCN para direcciones demo; fallback determinístico."""

    def geocodificar(self, direccion: str, zona: ZonaGeo) -> Coordenadas:
        coords = COORDENADAS_DEMO_NORMALIZADO.get(_normalizar(direccion))
        if coords is not None and zona.contiene(coords):
            return coords
        return super().geocodificar(direccion, zona)


def _estimacion_ruta(
    origen_dir: str, destino_dir: str, geocodificador: GeocodificadorDemo, zona: ZonaGeo
) -> tuple[Decimal, int]:
    """Devuelve (km_estimados, minutos_estimados) determinísticos a partir de las coordenadas."""
    o = geocodificador.geocodificar(origen_dir, zona)
    d = geocodificador.geocodificar(destino_dir, zona)
    lat1, lon1, lat2, lon2 = map(math.radians, (o.lat, o.lon, d.lat, d.lon))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    metros = 2 * 6_371_000 * math.asin(math.sqrt(h))
    km = max(5.0, round(metros * 1.35 / 1000, 1))
    minutos = max(12, round(km * 2.2))
    return Decimal(str(km)), minutos


# Camino de estados desde SOLICITADO hasta cada estado final, con el actor de cada paso.
CAMINO = [
    (E.ASIGNADO, Actor.DESPACHADOR),
    (E.ACEPTADO, Actor.CONDUCTOR),
    (E.EN_CAMINO, Actor.CONDUCTOR),
    (E.EN_ZONA, Actor.SISTEMA),
    (E.PASAJERO_A_BORDO, Actor.CONDUCTOR),
    (E.FINALIZADO, Actor.CONDUCTOR),
]

# (estado final, canal, sentido, horas desde ahora, conductor) — 15 por empresa.
# Los estados en ejecución se reparten entre las dos empresas para no repetir conductor (RN-03).
VIAJES = {
    0: [
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.URBANO, 3, None),
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.DESDE_AEROPUERTO, 6, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 1, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.URBANO, 2, None),
        (E.SOLICITADO, Canal.CONVENIO, Sentido.HACIA_AEROPUERTO, 4, None),
        (E.SOLICITADO, Canal.WHATSAPP, Sentido.URBANO, 26, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 3.5, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.HACIA_AEROPUERTO, 5.5, None),
        (E.EN_CAMINO, Canal.CONVENIO, Sentido.URBANO, 0.2, 1),
        (E.FINALIZADO, Canal.TELEFONO, Sentido.URBANO, -2, 0),
        (E.FINALIZADO, Canal.WEB, Sentido.DESDE_AEROPUERTO, -5, 1),
        (E.FINALIZADO, Canal.CONVENIO, Sentido.HACIA_AEROPUERTO, -8, 2),
        (E.FINALIZADO, Canal.WHATSAPP, Sentido.URBANO, -24, 3),
        (E.CANCELADO, Canal.TELEFONO, Sentido.URBANO, 5, None),
        (E.CANCELADO, Canal.WEB, Sentido.URBANO, 7, None),
    ],
    1: [
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.URBANO, 2, None),
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.HACIA_AEROPUERTO, 9, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 1.5, None),
        (E.SOLICITADO, Canal.WHATSAPP, Sentido.URBANO, 3, None),
        (E.SOLICITADO, Canal.CONVENIO, Sentido.URBANO, 5, None),
        (E.ACEPTADO, Canal.TELEFONO, Sentido.HACIA_AEROPUERTO, 2, 3),
        (E.EN_ZONA, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 0, 1),
        (E.PASAJERO_A_BORDO, Canal.CONVENIO, Sentido.URBANO, -0.3, 0),
        (E.ASIGNADO, Canal.WHATSAPP, Sentido.URBANO, 0.6, 2),
        (E.FINALIZADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, -3, 0),
        (E.FINALIZADO, Canal.WEB, Sentido.URBANO, -6, 2),
        (E.FINALIZADO, Canal.TELEFONO, Sentido.HACIA_AEROPUERTO, -10, 3),
        (E.FINALIZADO, Canal.CONVENIO, Sentido.URBANO, -27, 1),
        (E.CANCELADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 4, None),
        (E.CANCELADO, Canal.WEB, Sentido.URBANO, 8, None),
    ],
}

TARIFAS = [12000, 18500, 25000, 32000, 9800]
MONTOS_CONVENIO = [14500, 18000, 22000, 26500]
METODOS_DEMO = (
    MetodoPago.EFECTIVO,
    MetodoPago.TARJETA,
    MetodoPago.TRANSFERENCIA,
    MetodoPago.CONVENIO,
)
PASAJEROS_EXTRA = (
    ("Matías Riquelme", "+56900040001"),
    ("Valentina Soto", "+56900040002"),
    ("Sebastián Morales", "+56900040003"),
    ("Javiera Contreras", "+56900040004"),
    ("Tomás Herrera", "+56900040005"),
    ("Fernanda Muñoz", "+56900040006"),
)


def despachador_demo(empresa) -> Usuario:
    """El despachador que firman los datos demo: despacho@<empresa>.example y, si no existe, el despachador
    activo más antiguo. Una empresa puede tener varios despachadores (el producto lo permite), así que no se
    busca «el» despachador por rol. No crea ni cambia usuarios."""
    despachadores = empresa.usuarios.filter(rol=Rol.DESPACHADOR)
    elegido = despachadores.filter(email__iexact=f"despacho@{empresa.slug}.example").first()
    elegido = elegido or despachadores.filter(activo=True).order_by("id").first()
    if elegido is None:
        raise Usuario.DoesNotExist(f"La empresa {empresa.slug} no tiene un despachador activo.")
    return elegido


def _limites_locales(ahora):
    """Devuelve (hoy_local, inicio_hoy, fin_hoy, inicio_mes, inicio_mes_siguiente) en zona horaria local."""
    local = timezone.localtime(ahora)
    hoy = local.date()
    inicio_hoy = timezone.make_aware(datetime.combine(hoy, time(0, 0)))
    fin_hoy = inicio_hoy + timedelta(days=1)
    inicio_mes = timezone.make_aware(datetime.combine(hoy.replace(day=1), time(0, 0)))
    if hoy.month == 12:
        siguiente_mes = hoy.replace(year=hoy.year + 1, month=1, day=1)
    else:
        siguiente_mes = hoy.replace(month=hoy.month + 1, day=1)
    inicio_mes_siguiente = timezone.make_aware(datetime.combine(siguiente_mes, time(0, 0)))
    return hoy, inicio_hoy, fin_hoy, inicio_mes, inicio_mes_siguiente


def _turno_para_momento(conductor: Conductor, momento) -> Turno | None:
    return (
        conductor.turnos.filter(hora_inicio__lte=momento)
        .filter(Q(hora_termino__isnull=True) | Q(hora_termino__gte=momento))
        .order_by("-hora_inicio")
        .first()
    )


def _momento_hoy(ahora, indice: int, total: int, turno: Turno | None = None):
    """Genera un instante dentro de hoy (`America/Santiago`) y coherente con `turno` si se entrega."""
    _, inicio_hoy, _, _, _ = _limites_locales(ahora)
    piso = inicio_hoy + timedelta(minutes=5)
    if turno is not None:
        piso = max(piso, turno.hora_inicio + timedelta(minutes=10))
    techo = max(piso + timedelta(minutes=5), ahora - timedelta(minutes=10))
    if turno is not None and turno.hora_termino is not None:
        techo = min(techo, turno.hora_termino - timedelta(minutes=5))
    if piso >= techo:
        return max(inicio_hoy + timedelta(minutes=2), techo)
    fraccion = (indice + 1) / (total + 1)
    return piso + (techo - piso) * fraccion


def _asegurar_turno_historico(conductor: Conductor, dia, *, cerrado_con_motivo: bool = True) -> Turno:
    """Devuelve un turno cerrado del día indicado para el conductor, creándolo si no existe."""
    inicio = timezone.make_aware(datetime.combine(dia, time(9, 0)))
    termino = timezone.make_aware(datetime.combine(dia, time(19, 0)))
    existente = (
        conductor.turnos.filter(hora_inicio__lte=termino)
        .filter(Q(hora_termino__isnull=True) | Q(hora_termino__gte=inicio))
        .order_by("-hora_inicio")
        .first()
    )
    if existente is not None:
        return existente
    vehiculo = conductor.vehiculo_activo or conductor.asociaciones.first().vehiculo
    return Turno.objects.create(
        conductor=conductor,
        vehiculo=vehiculo,
        hora_inicio=inicio,
        hora_termino=termino if cerrado_con_motivo else None,
        motivo_termino=MotivoTerminoTurno.CONDUCTOR if cerrado_con_motivo else None,
    )


def _crear_viaje_finalizado(
    *,
    empresa,
    despachador: Usuario,
    conductor: Conductor,
    pasajero_datos: dict,
    origen_dir: str,
    destino_dir: str,
    sentido: str,
    canal: str,
    convenio: Convenio | None,
    recogida_en,
    registrado_en,
    monto: int,
    metodo: str,
    turno: Turno | None = None,
    actor_inicial: str = Actor.DESPACHADOR,
    usuario_inicial: Usuario | None = None,
    geocodificador=None,
) -> Viaje:
    """Crea un viaje completo hasta FINALIZADO con su HISTORIAL_ESTADO y PAGO_VIAJE."""
    geo = geocodificador or GeocodificadorDemo()
    km_est, min_est = _estimacion_ruta(
        origen_dir, destino_dir, geo, ZonaGeo.de_configuracion(empresa.configuracion)
    )
    viaje = servicios.crear_viaje(
        empresa=empresa,
        datos={
            "pasajero": pasajero_datos,
            "convenio": convenio,
            "sentido": sentido,
            "origen_dir": origen_dir,
            "destino_dir": destino_dir,
            "recogida_en": recogida_en,
            "tarifa": monto,
            "km_estimados": km_est,
            "minutos_estimados": min_est,
            "vuelo": None,
        },
        canal=canal,
        estado_inicial=E.SOLICITADO,
        actor=actor_inicial,
        usuario=usuario_inicial if usuario_inicial is not None else despachador,
        geocodificador=geo,
        validar_futuro=False,
    )
    viaje.refresh_from_db(fields=["tarifa"])
    monto_pago = viaje.tarifa if viaje.tarifa is not None else monto
    vehiculo = conductor.vehiculo_activo or conductor.asociaciones.first().vehiculo
    turno_viaje = turno or _turno_para_momento(conductor, recogida_en)
    for estado, actor in CAMINO:
        actor_usuario = (
            despachador
            if actor == Actor.DESPACHADOR
            else conductor.usuario
            if actor == Actor.CONDUCTOR
            else None
        )
        extra = {"conductor": conductor, "vehiculo": vehiculo} if estado == E.ASIGNADO else {}
        if estado == E.ACEPTADO:
            extra["turno"] = turno_viaje
        estados.transicionar(viaje, estado, actor=actor, usuario=actor_usuario, **extra)
        if estado == E.FINALIZADO:
            PagoViaje.objects.create(
                viaje=viaje,
                metodo=metodo,
                monto=monto_pago,
                registrado_en=registrado_en,
            )
    return viaje


def asegurar_convenio(empresa, numero_empresa: int, password: str) -> Convenio:
    """HU-34: convenio aprobado con la cuenta de su encargado (rol CONVENIO). Idempotente: si la cuenta
    `convenio@<slug>.example` ya tiene su convenio, no toca nada (tampoco su clave). Una base cargada antes de
    HU-34 tiene el convenio demo sin cuenta: se le asigna una en vez de crear otro."""
    email = f"convenio@{empresa.slug}.example"
    if not empresa.modulo_cuentas:
        return _asegurar_convenio_con_clave(empresa, numero_empresa, password, email)
    existente = Convenio.objects.filter(empresa=empresa, usuario__email=email).first()
    if existente is not None:
        return existente
    usuario = Usuario.objects.filter(email=email).first()
    if usuario is None:
        usuario = Usuario(
            empresa=empresa, email=email, nombre=f"Encargada Demo {numero_empresa + 1}", rol=Rol.CONVENIO
        )
        usuario.set_password(password)
        usuario.save()
    sin_cuenta = Convenio.objects.filter(
        empresa=empresa, usuario__isnull=True, estado=EstadoConvenio.APROBADO
    ).first()
    if sin_cuenta is not None:
        sin_cuenta.usuario = usuario
        sin_cuenta.encargado_nombre = sin_cuenta.encargado_nombre or usuario.nombre
        sin_cuenta.save(update_fields=["usuario", "encargado_nombre"])
        return sin_cuenta
    cuerpo = str(96000000 + numero_empresa)
    return Convenio.objects.create(
        empresa=empresa,
        cliente_nombre=f"Minera Demo {numero_empresa + 1} S.A.",
        cliente_rut=f"{cuerpo}-{digito_verificador(cuerpo)}",
        direccion="Av. Apoquindo 3000, Las Condes",
        encargado_nombre=usuario.nombre,
        encargado_telefono=f"+5690002{numero_empresa}001",
        estado=EstadoConvenio.APROBADO,
        usuario=usuario,
    )


def _asegurar_convenio_con_clave(empresa, numero_empresa: int, password: str, email: str) -> Convenio:
    """CC-23: sin el módulo de cuentas, el convenio demo no tiene cuenta: pide en el formulario público con
    `convenio@<slug>.example` y la clave del convenio, que en los datos demo es `DATOS_DEMO_PASSWORD` (solo se
    guarda su hash, como al aprobar). Idempotente: una clave que ya existe no cambia (el administrador pudo
    regenerarla). Una base cargada antes tiene el convenio con cuenta: se le quita la cuenta y esta queda
    inactiva (no se borra)."""
    convenio = (
        Convenio.objects.filter(empresa=empresa, contacto_correo=email).first()
        or Convenio.objects.filter(empresa=empresa, usuario__email=email).first()
    )
    if convenio is None:
        cuerpo = str(96000000 + numero_empresa)
        convenio = Convenio.objects.create(
            empresa=empresa,
            cliente_nombre=f"Minera Demo {numero_empresa + 1} S.A.",
            cliente_rut=f"{cuerpo}-{digito_verificador(cuerpo)}",
            direccion="Av. Apoquindo 3000, Las Condes",
            encargado_nombre=f"Encargada Demo {numero_empresa + 1}",
            encargado_telefono=f"+5690002{numero_empresa}001",
            estado=EstadoConvenio.APROBADO,
            contacto_correo=email,
        )
    elif convenio.usuario_id is not None:
        cuenta = convenio.usuario
        convenio.usuario = None
        convenio.contacto_correo = email
        convenio.save(update_fields=["usuario", "contacto_correo"])
        cuenta.activo = False
        cuenta.save(update_fields=["activo"])
    if not convenio.clave_hash:
        convenio.clave_hash = make_password(normalizar_clave(password))
        convenio.clave_version += 1
        convenio.clave_generada_en = timezone.now()
        convenio.save(update_fields=["clave_hash", "clave_version", "clave_generada_en"])
    return convenio


def asegurar_pasajero(empresa, numero_empresa: int, password: str) -> CuentaPasajero | None:
    """HU-35 / CC-18: cuenta demo activa de pasajero en empresas con `modulo_cuentas`.

    Idempotente: si `pasajero@<slug>.example` ya tiene cuenta y viajes propios, no los duplica.
    """
    if not empresa.modulo_cuentas:
        return None
    email = f"pasajero@{empresa.slug}.example"
    nombre = f"Camila Pasajera Demo {numero_empresa + 1}"
    usuario = Usuario.objects.filter(email=email).first()
    if usuario is None:
        usuario = Usuario(empresa=empresa, email=email, nombre=nombre, rol=Rol.PASAJERO, activo=True)
        usuario.set_password(password)
        usuario.save()
    ahora = timezone.now().replace(second=0, microsecond=0)
    cuenta = CuentaPasajero.objects.filter(usuario=usuario).select_related("pasajero").first()
    if cuenta is None:
        telefono = f"+5690003{numero_empresa}001"
        pasajero, _ = Pasajero.objects.get_or_create(
            empresa=empresa,
            telefono=telefono,
            defaults={"nombre": usuario.nombre, "verificado_en": ahora, "privacidad_aceptada_en": ahora},
        )
        cuenta = CuentaPasajero.objects.create(
            usuario=usuario,
            empresa=empresa,
            nombre=usuario.nombre,
            telefono=telefono,
            pasajero=pasajero,
            confirmada_en=ahora,
            privacidad_aceptada_en=ahora,
            privacidad_version=settings.AVISO_PRIVACIDAD_VERSION,
            acepta_avisos_correo=True,
        )
    if Viaje.objects.filter(empresa=empresa, pasajero=cuenta.pasajero).exists():
        return cuenta

    datos_pasajero = {"nombre": cuenta.nombre, "telefono": cuenta.telefono}
    geocodificador = GeocodificadorDemo()
    km_est, min_est = _estimacion_ruta(
        AEROPUERTO, DIRECCIONES[0], geocodificador, ZonaGeo.de_configuracion(empresa.configuracion)
    )
    servicios.crear_viaje(
        empresa=empresa,
        datos={
            "pasajero": datos_pasajero,
            "convenio": None,
            "sentido": Sentido.DESDE_AEROPUERTO,
            "origen_dir": AEROPUERTO,
            "destino_dir": DIRECCIONES[0],
            "recogida_en": ahora + timedelta(hours=5),
            "tarifa": 18500,
            "km_estimados": km_est,
            "minutos_estimados": min_est,
            "vuelo": {"numero": "LA320", "hora_programada": ahora + timedelta(hours=4, minutes=40)},
        },
        canal=Canal.WEB,
        estado_inicial=E.SOLICITADO,
        actor=Actor.PASAJERO,
        usuario=usuario,
        geocodificador=geocodificador,
        validar_futuro=False,
    )
    conductor = Conductor.objects.filter(usuario__empresa=empresa).order_by("id").first()
    if conductor is not None:
        despachador = despachador_demo(empresa)
        recogida_pasada = ahora - timedelta(days=2)
        _crear_viaje_finalizado(
            empresa=empresa,
            despachador=despachador,
            conductor=conductor,
            pasajero_datos=datos_pasajero,
            origen_dir=DIRECCIONES[1],
            destino_dir=AEROPUERTO,
            sentido=Sentido.HACIA_AEROPUERTO,
            canal=Canal.WEB,
            convenio=None,
            recogida_en=recogida_pasada,
            registrado_en=recogida_pasada + timedelta(minutes=45),
            monto=25000,
            metodo=MetodoPago.TARJETA,
            actor_inicial=Actor.PASAJERO,
            usuario_inicial=usuario,
        )
    return cuenta


def asegurar_viajes_convenio_demo(empresa, conductores: list[Conductor]) -> int:
    """Precarga de forma idempotente reservas y cobros para los convenios aprobados de la empresa:
    - 2 reservas SOLICITADO para hoy o próximas horas (listas para asignar).
    - 4 reservas FINALIZADO en el mes en curso (al menos 2 de hoy en `America/Santiago`) con `CONVENIO`.
    """
    convenios = list(Convenio.objects.filter(empresa=empresa, estado=EstadoConvenio.APROBADO).order_by("id"))
    if not convenios or not conductores:
        return 0

    despachador = despachador_demo(empresa)
    ahora = timezone.now().replace(second=0, microsecond=0)
    hoy_local, inicio_hoy, fin_hoy, inicio_mes, inicio_mes_siguiente = _limites_locales(ahora)
    geocodificador = GeocodificadorDemo()
    zona_geo = ZonaGeo.de_configuracion(empresa.configuracion)
    creados = 0
    conductores_disponibles = [c for c in conductores if c.vehiculo_activo_id is not None] or conductores

    for indice_conv, convenio in enumerate(convenios):
        solicitados_hoy = Viaje.objects.filter(
            empresa=empresa,
            convenio=convenio,
            canal=Canal.CONVENIO,
            estado=E.SOLICITADO,
            recogida_en__gte=inicio_hoy,
            recogida_en__lte=ahora + timedelta(hours=24),
        ).count()
        for idx in range(max(0, 2 - solicitados_hoy)):
            nombre_p, tel_p = PASAJEROS_EXTRA[(indice_conv * 2 + idx) % len(PASAJEROS_EXTRA)]
            sentido = Sentido.URBANO if idx % 2 == 0 else Sentido.HACIA_AEROPUERTO
            origen = DIRECCIONES[(idx + 1) % len(DIRECCIONES)]
            destino = (
                AEROPUERTO
                if sentido == Sentido.HACIA_AEROPUERTO
                else DIRECCIONES[(idx + 4) % len(DIRECCIONES)]
            )
            km_est, min_est = _estimacion_ruta(origen, destino, geocodificador, zona_geo)
            servicios.crear_viaje(
                empresa=empresa,
                datos={
                    "pasajero": {"nombre": nombre_p, "telefono": tel_p},
                    "convenio": convenio,
                    "sentido": sentido,
                    "origen_dir": origen,
                    "destino_dir": destino,
                    "recogida_en": ahora + timedelta(hours=2 + idx * 2),
                    "tarifa": MONTOS_CONVENIO[(idx + 1) % len(MONTOS_CONVENIO)],
                    "km_estimados": km_est,
                    "minutos_estimados": min_est,
                    "vuelo": None,
                },
                canal=Canal.CONVENIO,
                estado_inicial=E.SOLICITADO,
                actor=Actor.DESPACHADOR,
                usuario=despachador,
                geocodificador=geocodificador,
                validar_futuro=False,
            )
            creados += 1

        qs_mes = Viaje.objects.filter(
            empresa=empresa,
            convenio=convenio,
            canal=Canal.CONVENIO,
            estado=E.FINALIZADO,
            pago__metodo=MetodoPago.CONVENIO,
            pago__registrado_en__gte=inicio_mes,
            pago__registrado_en__lt=inicio_mes_siguiente,
        )
        hoy_count = qs_mes.filter(
            pago__registrado_en__gte=inicio_hoy, pago__registrado_en__lt=fin_hoy
        ).count()
        mes_count = qs_mes.count()
        faltan_hoy = max(0, 2 - hoy_count)
        faltan_mes = max(0, 4 - (mes_count + faltan_hoy))

        for idx in range(faltan_hoy):
            conductor = conductores_disponibles[idx % len(conductores_disponibles)]
            turno = _turno_para_momento(conductor, ahora)
            registrado_en = _momento_hoy(ahora, idx, faltan_hoy, turno=turno)
            recogida_en = max(
                turno.hora_inicio + timedelta(minutes=2) if turno else registrado_en - timedelta(minutes=30),
                registrado_en - timedelta(minutes=30),
            )
            nombre_p, tel_p = PASAJEROS_EXTRA[(idx + 2) % len(PASAJEROS_EXTRA)]
            _crear_viaje_finalizado(
                empresa=empresa,
                despachador=despachador,
                conductor=conductor,
                pasajero_datos={"nombre": nombre_p, "telefono": tel_p},
                origen_dir=DIRECCIONES[idx % len(DIRECCIONES)],
                destino_dir=DIRECCIONES[(idx + 3) % len(DIRECCIONES)],
                sentido=Sentido.URBANO,
                canal=Canal.CONVENIO,
                convenio=convenio,
                recogida_en=recogida_en,
                registrado_en=registrado_en,
                monto=MONTOS_CONVENIO[idx % len(MONTOS_CONVENIO)],
                metodo=MetodoPago.CONVENIO,
                turno=turno,
                geocodificador=geocodificador,
            )
            creados += 1

        for idx in range(faltan_mes):
            conductor = conductores[(idx + 1) % len(conductores)]
            if hoy_local.day > 1:
                dias_atras = min(idx + 1, hoy_local.day - 1)
                dia_obj = hoy_local - timedelta(days=dias_atras)
                turno = _asegurar_turno_historico(conductor, dia_obj)
                hora_base = timezone.make_aware(datetime.combine(dia_obj, time(14 + idx * 2, 15)))
                registrado_en = min(hora_base, turno.hora_termino or hora_base)
                recogida_en = registrado_en - timedelta(minutes=35)
            else:
                turno = _turno_para_momento(conductor, ahora) or _asegurar_turno_historico(
                    conductor, hoy_local, cerrado_con_motivo=False
                )
                registrado_en = _momento_hoy(ahora, idx + faltan_hoy, faltan_hoy + faltan_mes, turno=turno)
                recogida_en = max(
                    turno.hora_inicio + timedelta(minutes=2)
                    if turno
                    else registrado_en - timedelta(minutes=25),
                    registrado_en - timedelta(minutes=25),
                )
            nombre_p, tel_p = PASAJEROS_EXTRA[(idx + 4) % len(PASAJEROS_EXTRA)]
            _crear_viaje_finalizado(
                empresa=empresa,
                despachador=despachador,
                conductor=conductor,
                pasajero_datos={"nombre": nombre_p, "telefono": tel_p},
                origen_dir=DIRECCIONES[(idx + 2) % len(DIRECCIONES)],
                destino_dir=AEROPUERTO if idx % 2 else DIRECCIONES[(idx + 5) % len(DIRECCIONES)],
                sentido=Sentido.HACIA_AEROPUERTO if idx % 2 else Sentido.URBANO,
                canal=Canal.CONVENIO,
                convenio=convenio,
                recogida_en=recogida_en,
                registrado_en=registrado_en,
                monto=MONTOS_CONVENIO[(idx + 2) % len(MONTOS_CONVENIO)],
                metodo=MetodoPago.CONVENIO,
                turno=turno,
                geocodificador=geocodificador,
            )
            creados += 1

    return creados


def _asegurar_turno_pendiente_caja(empresa, conductors: list[Conductor], ahora) -> Turno:
    pendiente = (
        Turno.objects.filter(
            conductor__usuario__empresa=empresa, hora_termino__isnull=False, cierre_caja__isnull=True
        )
        .order_by("-hora_termino")
        .first()
    )
    if pendiente is not None:
        return pendiente
    conductor = conductors[-1]
    vehiculo = conductor.vehiculo_activo or conductor.asociaciones.first().vehiculo
    return Turno.objects.create(
        conductor=conductor,
        vehiculo=vehiculo,
        hora_inicio=ahora - timedelta(hours=13),
        hora_termino=ahora - timedelta(hours=8),
        motivo_termino=MotivoTerminoTurno.CONDUCTOR,
    )


def asegurar_viajes_reportes_y_caja_demo(empresa, conductores: list[Conductor]) -> int:
    """Asegura de forma idempotente viajes FINALIZADO con todos los métodos de pago (hoy y días recientes),
    turnos vinculados y efectivo en turno pendiente para Cierre de caja y Reportes."""
    if not conductores:
        return 0

    despachador = despachador_demo(empresa)
    administrador = empresa.usuarios.filter(rol=Rol.ADMINISTRADOR).first() or despachador
    convenio = Convenio.objects.filter(empresa=empresa, estado=EstadoConvenio.APROBADO).order_by("id").first()
    ahora = timezone.now().replace(second=0, microsecond=0)
    hoy_local, inicio_hoy, fin_hoy, _, _ = _limites_locales(ahora)
    geocodificador = GeocodificadorDemo()
    creados = 0

    # 1. Turno cerrado sin cierre de caja con efectivo real registrado.
    turno_pendiente = _asegurar_turno_pendiente_caja(empresa, conductores, ahora)
    if not Viaje.objects.filter(
        turno=turno_pendiente, estado=E.FINALIZADO, pago__metodo=MetodoPago.EFECTIVO
    ).exists():
        duracion = max(timedelta(minutes=40), turno_pendiente.hora_termino - turno_pendiente.hora_inicio)
        paso = duracion / 3
        for idx, (metodo, monto) in enumerate(((MetodoPago.EFECTIVO, 16500), (MetodoPago.TARJETA, 21000))):
            registrado_en = min(
                turno_pendiente.hora_inicio + paso * (idx + 1),
                turno_pendiente.hora_termino - timedelta(minutes=10),
            )
            recogida_en = max(
                turno_pendiente.hora_inicio + timedelta(minutes=5), registrado_en - timedelta(minutes=30)
            )
            nombre_p, tel_p = PASAJEROS_EXTRA[idx % len(PASAJEROS_EXTRA)]
            _crear_viaje_finalizado(
                empresa=empresa,
                despachador=despachador,
                conductor=turno_pendiente.conductor,
                pasajero_datos={"nombre": nombre_p, "telefono": tel_p},
                origen_dir=DIRECCIONES[(idx + 2) % len(DIRECCIONES)],
                destino_dir=DIRECCIONES[(idx + 5) % len(DIRECCIONES)],
                sentido=Sentido.URBANO,
                canal=Canal.TELEFONO,
                convenio=None,
                recogida_en=recogida_en,
                registrado_en=registrado_en,
                monto=monto,
                metodo=metodo,
                turno=turno_pendiente,
                geocodificador=geocodificador,
            )
            creados += 1

    # 2. Turno histórico cerrado con su CierreCaja conciliado (si la empresa aún no tiene ninguno).
    if not CierreCaja.objects.filter(turno__conductor__usuario__empresa=empresa).exists():
        dia_hist = hoy_local - timedelta(days=2)
        turno_hist = _asegurar_turno_historico(conductores[0], dia_hist)
        efectivo_hist = 0
        for idx, (metodo, monto) in enumerate(
            ((MetodoPago.EFECTIVO, 14000), (MetodoPago.TRANSFERENCIA, 19000))
        ):
            registrado_en = timezone.make_aware(datetime.combine(dia_hist, time(11 + idx * 3, 20)))
            recogida_en = registrado_en - timedelta(minutes=35)
            nombre_p, tel_p = PASAJEROS_EXTRA[(idx + 2) % len(PASAJEROS_EXTRA)]
            viaje_hist = _crear_viaje_finalizado(
                empresa=empresa,
                despachador=despachador,
                conductor=conductores[0],
                pasajero_datos={"nombre": nombre_p, "telefono": tel_p},
                origen_dir=DIRECCIONES[(idx + 1) % len(DIRECCIONES)],
                destino_dir=DIRECCIONES[(idx + 4) % len(DIRECCIONES)],
                sentido=Sentido.URBANO,
                canal=Canal.WEB if idx else Canal.TELEFONO,
                convenio=None,
                recogida_en=recogida_en,
                registrado_en=registrado_en,
                monto=monto,
                metodo=metodo,
                turno=turno_hist,
                geocodificador=geocodificador,
            )
            creados += 1
            if metodo == MetodoPago.EFECTIVO:
                efectivo_hist += viaje_hist.pago.monto
        if not CierreCaja.objects.filter(turno=turno_hist).exists():
            CierreCaja.objects.create(
                turno=turno_hist,
                monto_registrado=efectivo_hist,
                monto_rendido=efectivo_hist,
                diferencia=0,
                responsable=administrador,
            )

    # 2b. Turno histórico cerrado con CierreCaja con diferencia y observación (cuadratura en vivo).
    if (
        not CierreCaja.objects.filter(turno__conductor__usuario__empresa=empresa)
        .exclude(diferencia=0)
        .exists()
    ):
        conductor_dif = conductores[2] if len(conductores) > 2 else conductores[0]
        dia_dif = hoy_local - timedelta(days=3)
        turno_dif = _asegurar_turno_historico(conductor_dif, dia_dif)
        if not CierreCaja.objects.filter(turno=turno_dif).exists():
            reg_dif = timezone.make_aware(datetime.combine(dia_dif, time(13, 30)))
            viaje_dif = _crear_viaje_finalizado(
                empresa=empresa,
                despachador=despachador,
                conductor=conductor_dif,
                pasajero_datos={"nombre": "Patricia Navarro", "telefono": "+56900040009"},
                origen_dir=DIRECCIONES[0],
                destino_dir=DIRECCIONES[2],
                sentido=Sentido.URBANO,
                canal=Canal.TELEFONO,
                convenio=None,
                recogida_en=reg_dif - timedelta(minutes=30),
                registrado_en=reg_dif,
                monto=18000,
                metodo=MetodoPago.EFECTIVO,
                turno=turno_dif,
                geocodificador=geocodificador,
            )
            creados += 1
            efectivo_dif = viaje_dif.pago.monto
            servicio_turnos.cerrar_caja(
                turno_dif.pk,
                empresa_id=empresa.pk,
                monto_rendido=max(0, efectivo_dif - 500),
                observacion="Faltante de $500 por vuelto en peaje Ruta 68.",
                usuario=administrador,
            )

    # 3. Asegurar los 4 métodos de pago hoy (America/Santiago) en turnos abiertos del día.
    conductores_hoy = [c for c in conductores if c.vehiculo_activo_id is not None] or conductores
    metodos_hoy = set(
        Viaje.objects.filter(
            empresa=empresa,
            estado=E.FINALIZADO,
            pago__registrado_en__gte=inicio_hoy,
            pago__registrado_en__lt=fin_hoy,
        ).values_list("pago__metodo", flat=True)
    )
    faltantes = [m for m in METODOS_DEMO if m not in metodos_hoy]
    for idx, metodo in enumerate(faltantes):
        conductor = conductores_hoy[idx % len(conductores_hoy)]
        turno = _turno_para_momento(conductor, ahora)
        registrado_en = _momento_hoy(ahora, idx, len(faltantes), turno=turno)
        recogida_en = max(
            turno.hora_inicio + timedelta(minutes=2) if turno else registrado_en - timedelta(minutes=30),
            registrado_en - timedelta(minutes=30),
        )
        es_conv = metodo == MetodoPago.CONVENIO and convenio is not None
        nombre_p, tel_p = PASAJEROS_EXTRA[(idx + 3) % len(PASAJEROS_EXTRA)]
        _crear_viaje_finalizado(
            empresa=empresa,
            despachador=despachador,
            conductor=conductor,
            pasajero_datos={"nombre": nombre_p, "telefono": tel_p},
            origen_dir=DIRECCIONES[idx % len(DIRECCIONES)],
            destino_dir=DIRECCIONES[(idx + 3) % len(DIRECCIONES)],
            sentido=Sentido.URBANO,
            canal=Canal.CONVENIO if es_conv else Canal.TELEFONO,
            convenio=convenio if es_conv else None,
            recogida_en=recogida_en,
            registrado_en=registrado_en,
            monto=TARIFAS[idx % len(TARIFAS)],
            metodo=metodo,
            turno=turno,
            geocodificador=geocodificador,
        )
        creados += 1

    # 4. Completar hasta al menos 10 viajes FINALIZADO recientes (hoy + últimos días de la semana).
    inicio_semana = inicio_hoy - timedelta(days=6)
    recientes = Viaje.objects.filter(
        empresa=empresa,
        estado=E.FINALIZADO,
        pago__registrado_en__gte=inicio_semana,
        pago__registrado_en__lt=fin_hoy,
    ).count()
    faltan_recientes = max(0, 10 - recientes)
    for idx in range(faltan_recientes):
        conductor = conductores[idx % len(conductores)]
        metodo = METODOS_DEMO[idx % len(METODOS_DEMO)]
        es_conv = metodo == MetodoPago.CONVENIO and convenio is not None
        dias_atras = (idx % 3) + 1  # ayer, hace 2 días, hace 3 días (si es día 2+ evita duplicar cierre)
        dia_obj = hoy_local - timedelta(days=dias_atras)
        turno = conductor.turnos.filter(
            hora_inicio__lte=timezone.make_aware(datetime.combine(dia_obj, time(19, 0))),
            hora_termino__gte=timezone.make_aware(datetime.combine(dia_obj, time(9, 0))),
            cierre_caja__isnull=True,
        ).first()
        if turno is None:
            # Usa hoy para no dejar turnos pasados sin cerrar si el día ya tiene cierre.
            conductor_hoy = conductores_hoy[idx % len(conductores_hoy)]
            turno = _turno_para_momento(conductor_hoy, ahora)
            registrado_en = _momento_hoy(ahora, idx, faltan_recientes, turno=turno)
            recogida_en = max(
                turno.hora_inicio + timedelta(minutes=2) if turno else registrado_en - timedelta(minutes=25),
                registrado_en - timedelta(minutes=25),
            )
            conductor = conductor_hoy
        else:
            registrado_en = min(
                timezone.make_aware(datetime.combine(dia_obj, time(15 + (idx % 3), 10))),
                (turno.hora_termino - timedelta(minutes=15)) if turno.hora_termino else ahora,
            )
            recogida_en = max(turno.hora_inicio + timedelta(minutes=5), registrado_en - timedelta(minutes=30))
        nombre_p, tel_p = PASAJEROS_EXTRA[(idx + 1) % len(PASAJEROS_EXTRA)]
        _crear_viaje_finalizado(
            empresa=empresa,
            despachador=despachador,
            conductor=conductor,
            pasajero_datos={"nombre": nombre_p, "telefono": tel_p},
            origen_dir=DIRECCIONES[(idx + 2) % len(DIRECCIONES)],
            destino_dir=DIRECCIONES[(idx + 5) % len(DIRECCIONES)],
            sentido=Sentido.URBANO,
            canal=Canal.CONVENIO if es_conv else Canal.WEB,
            convenio=convenio if es_conv else None,
            recogida_en=recogida_en,
            registrado_en=registrado_en,
            monto=TARIFAS[(idx + 1) % len(TARIFAS)],
            metodo=metodo,
            turno=turno,
            geocodificador=geocodificador,
        )
        creados += 1

    return creados


def cargar(empresa, numero_empresa: int, conductores, faker, password: str) -> int:
    """Crea los viajes de la empresa si todavía no tiene. Devuelve cuántos creó."""
    if Viaje.objects.filter(empresa=empresa).exists():
        return 0
    despachador = despachador_demo(empresa)
    convenio = asegurar_convenio(empresa, numero_empresa, password)
    pasajeros = [
        {"nombre": faker.name(), "telefono": f"+5690001{numero_empresa}{i:03d}"} for i in range(1, 9)
    ]
    ahora = timezone.now().replace(second=0, microsecond=0)
    geocodificador = GeocodificadorDemo()
    zona_geo = ZonaGeo.de_configuracion(empresa.configuracion)

    for n, (final, canal, sentido, horas, i_conductor) in enumerate(VIAJES[numero_empresa]):
        recogida = ahora + timedelta(hours=horas)
        origen = AEROPUERTO if sentido == Sentido.DESDE_AEROPUERTO else DIRECCIONES[n % len(DIRECCIONES)]
        destino = (
            AEROPUERTO if sentido == Sentido.HACIA_AEROPUERTO else DIRECCIONES[(n + 3) % len(DIRECCIONES)]
        )
        vuelo = None
        if sentido == Sentido.DESDE_AEROPUERTO:
            vuelo = {"numero": f"LA{300 + n}", "hora_programada": recogida - timedelta(minutes=20)}
        km_est, min_est = _estimacion_ruta(origen, destino, geocodificador, zona_geo)
        datos = {
            "pasajero": pasajeros[n % len(pasajeros)],
            "convenio": convenio if canal == Canal.CONVENIO else None,
            "sentido": sentido,
            "origen_dir": origen,
            "destino_dir": destino,
            "recogida_en": recogida,
            "tarifa": TARIFAS[n % len(TARIFAS)],
            "km_estimados": km_est,
            "minutos_estimados": min_est,
            "vuelo": vuelo,
        }
        desde_portal = canal == Canal.WEB
        viaje = servicios.crear_viaje(
            empresa=empresa,
            datos=datos,
            canal=canal,
            estado_inicial=E.PENDIENTE_CONFIRMACION if desde_portal else E.SOLICITADO,
            actor=Actor.PASAJERO if desde_portal else Actor.DESPACHADOR,
            usuario=None if desde_portal else despachador,
            geocodificador=geocodificador,
            validar_futuro=False,
        )
        viaje.refresh_from_db(fields=["tarifa"])
        if final == E.PENDIENTE_CONFIRMACION:
            continue
        if final == E.CANCELADO and desde_portal:
            estados.transicionar(
                viaje,
                E.CANCELADO,
                actor=Actor.PASAJERO,
                motivo_cancelacion="El pasajero canceló su viaje desde el portal.",
                origen_cancelacion=OrigenCancelacion.PASAJERO,
            )
            continue
        if desde_portal:
            estados.transicionar(viaje, E.SOLICITADO, actor=Actor.PASAJERO)
        if final == E.CANCELADO:
            servicios.cancelar_viaje(
                viaje,
                motivo="Pasajero solicitó anulación telefónica por cambio de itinerario.",
                usuario=despachador,
            )
            continue
        if final == E.SOLICITADO:
            continue
        conductor = conductores[i_conductor]
        for estado, actor in CAMINO:
            usuario = (
                despachador
                if actor == Actor.DESPACHADOR
                else conductor.usuario
                if actor == Actor.CONDUCTOR
                else None
            )
            extra = (
                {
                    "conductor": conductor,
                    "vehiculo": conductor.vehiculo_activo or conductor.asociaciones.first().vehiculo,
                }
                if estado == E.ASIGNADO
                else {}
            )
            if estado == E.ACEPTADO:
                # HU-31: el turno del conductor que contiene la recogida, si lo hay.
                extra["turno"] = _turno_para_momento(conductor, recogida)
            estados.transicionar(viaje, estado, actor=actor, usuario=usuario, **extra)
            if estado == E.FINALIZADO:
                # RN-10: ningún viaje finaliza sin método y monto; respeta CONVENIO y cubre TRANSFERENCIA.
                metodo = (
                    MetodoPago.CONVENIO
                    if canal == Canal.CONVENIO
                    else (MetodoPago.EFECTIVO, MetodoPago.TARJETA, MetodoPago.TRANSFERENCIA)[n % 3]
                )
                PagoViaje.objects.create(
                    viaje=viaje,
                    metodo=metodo,
                    monto=viaje.tarifa if viaje.tarifa is not None else TARIFAS[n % len(TARIFAS)],
                    registrado_en=recogida + timedelta(minutes=40),
                )
            if estado == final:
                break
    asegurar_vuelos_demo_vigentes(empresa)
    return len(VIAJES[numero_empresa])


def asegurar_cotizaciones_demo(empresa) -> int:
    """Asegura de forma idempotente que los viajes demo de `transportes-andes` tengan ubicación real,
    cotización calculada y `PagoViaje` alineado (sin tocar pagos ya incluidos en un `CierreCaja`)."""
    if empresa.slug != "transportes-andes" or versiones.vigente(empresa.pk) is None:
        return 0
    geocodificador = GeocodificadorDemo()
    zona_geo = ZonaGeo.de_configuracion(empresa.configuracion)
    turnos_cerrados = set(
        CierreCaja.objects.filter(turno__conductor__usuario__empresa=empresa).values_list(
            "turno_id", flat=True
        )
    )
    viajes = (
        Viaje.objects.filter(empresa=empresa)
        .filter(Q(cotizacion__isnull=True) | Q(cotizacion__por_calcular__isnull=False))
        .select_related("cotizacion", "pago")
    )
    actualizados = 0
    for viaje in viajes:
        campos = []
        o_coords = COORDENADAS_DEMO_NORMALIZADO.get(_normalizar(viaje.origen_dir))
        if o_coords is not None and zona_geo.contiene(o_coords):
            nuevo_o = Point(o_coords.lon, o_coords.lat, srid=4326)
            if (
                viaje.origen_geo is None
                or abs(viaje.origen_geo.x - nuevo_o.x) > 1e-5
                or abs(viaje.origen_geo.y - nuevo_o.y) > 1e-5
            ):
                viaje.origen_geo = nuevo_o
                campos.append("origen_geo")
        d_coords = COORDENADAS_DEMO_NORMALIZADO.get(_normalizar(viaje.destino_dir))
        if d_coords is not None and zona_geo.contiene(d_coords):
            nuevo_d = Point(d_coords.lon, d_coords.lat, srid=4326)
            if (
                viaje.destino_geo is None
                or abs(viaje.destino_geo.x - nuevo_d.x) > 1e-5
                or abs(viaje.destino_geo.y - nuevo_d.y) > 1e-5
            ):
                viaje.destino_geo = nuevo_d
                campos.append("destino_geo")
        if viaje.km_estimados is None or viaje.minutos_estimados is None:
            km_est, min_est = _estimacion_ruta(viaje.origen_dir, viaje.destino_dir, geocodificador, zona_geo)
            if viaje.km_estimados is None:
                viaje.km_estimados = km_est
                campos.append("km_estimados")
            if viaje.minutos_estimados is None:
                viaje.minutos_estimados = min_est
                campos.append("minutos_estimados")
        if campos:
            viaje.save(update_fields=campos)

        res = cotizacion.cotizar(viaje, fijar=viaje.estado != E.PENDIENTE_CONFIRMACION)
        if res is None:
            continue
        viaje.refresh_from_db(fields=["tarifa"])
        if viaje.estado == E.FINALIZADO and viaje.tarifa is not None:
            pago = PagoViaje.objects.filter(viaje=viaje).first()
            if pago is not None and viaje.turno_id not in turnos_cerrados and pago.monto != viaje.tarifa:
                PagoViaje.objects.filter(pk=pago.pk).update(monto=viaje.tarifa)
        actualizados += 1
    return actualizados


def _asegurar_cuenta_convenio_demo(
    empresa, *, email: str, nombre: str, password: str | None
) -> tuple[Usuario, bool]:
    """HU-34 / CC-16: crea o actualiza de forma idempotente el Usuario (rol CONVENIO) de un convenio demo."""
    usuario = Usuario.objects.filter(email__iexact=email).first()
    if usuario is None:
        usuario = Usuario(
            empresa=empresa,
            email=email,
            nombre=nombre,
            rol=Rol.CONVENIO,
            activo=True,
        )
        if password:
            usuario.set_password(password)
        else:
            usuario.set_unusable_password()
        usuario.save()
        return usuario, True

    campos = []
    if usuario.empresa_id != empresa.pk:
        usuario.empresa = empresa
        campos.append("empresa")
    if usuario.rol != Rol.CONVENIO:
        usuario.rol = Rol.CONVENIO
        campos.append("rol")
    if usuario.nombre != nombre:
        usuario.nombre = nombre
        campos.append("nombre")
    if not usuario.activo:
        usuario.activo = True
        campos.append("activo")
    if usuario.debe_cambiar_password or usuario.password_temporal_vence is not None:
        usuario.debe_cambiar_password = False
        usuario.password_temporal_vence = None
        campos.extend(["debe_cambiar_password", "password_temporal_vence"])
    if password and not usuario.check_password(password):
        usuario.set_password(password)
        campos.append("password")
    if campos:
        usuario.save(update_fields=campos)
    return usuario, False


def asegurar_convenios_estado_demo(empresa, password: str | None = None) -> int:
    """Crea o actualiza de forma idempotente los convenios EN_REVISION y RECHAZADO de `transportes-andes`
    bajo el flujo de autorregistro con cuenta propia (`rol=CONVENIO`, HU-34 / CC-16) y asegura los registros
    iniciales en AUDITORIA (HU-12 / RN-12) para los convenios demo resueltos."""
    if empresa.slug != "transportes-andes":
        return 0
    administrador = (
        empresa.usuarios.filter(rol=Rol.ADMINISTRADOR, email__iexact=f"admin@{empresa.slug}.example").first()
        or empresa.usuarios.filter(rol=Rol.ADMINISTRADOR).order_by("id").first()
    )

    usuarios_creados = 0
    correo_hotel = "reservas@hotelcordillera.example"
    usuario_hotel, creado_hotel = _asegurar_cuenta_convenio_demo(
        empresa, email=correo_hotel, nombre="Carolina Vega", password=password
    )
    if creado_hotel:
        usuarios_creados += 1

    cuerpo_hotel = "77111222"
    rut_hotel = f"{cuerpo_hotel}-{digito_verificador(cuerpo_hotel)}"
    en_revision = (
        Convenio.objects.filter(empresa=empresa, cliente_nombre="Hotel Cordillera SpA").first()
        or Convenio.objects.filter(empresa=empresa, cliente_rut=rut_hotel).first()
        or Convenio.objects.filter(empresa=empresa, usuario=usuario_hotel).first()
    )
    if en_revision is None:
        Convenio.objects.create(
            empresa=empresa,
            cliente_nombre="Hotel Cordillera SpA",
            cliente_rut=rut_hotel,
            direccion="Av. Apoquindo 5200, Las Condes",
            encargado_nombre="Carolina Vega",
            encargado_telefono="+56900020101",
            contacto_correo=correo_hotel,
            correos_autorizados=[correo_hotel],
            viajes_estimados_mes=35,
            estado=EstadoConvenio.EN_REVISION,
            usuario=usuario_hotel,
        )
    else:
        campos_hotel = []
        if en_revision.usuario_id != usuario_hotel.pk:
            en_revision.usuario = usuario_hotel
            campos_hotel.append("usuario")
        if en_revision.contacto_correo != correo_hotel:
            en_revision.contacto_correo = correo_hotel
            campos_hotel.append("contacto_correo")
        correos_hotel = list(en_revision.correos_autorizados or [])
        if correo_hotel not in [c.lower() for c in correos_hotel]:
            en_revision.correos_autorizados = [correo_hotel, *correos_hotel]
            campos_hotel.append("correos_autorizados")
        if en_revision.estado != EstadoConvenio.EN_REVISION:
            en_revision.estado = EstadoConvenio.EN_REVISION
            en_revision.motivo_rechazo = None
            en_revision.revisado_por = None
            en_revision.revisado_en = None
            campos_hotel.extend(["estado", "motivo_rechazo", "revisado_por", "revisado_en"])
        if campos_hotel:
            en_revision.save(update_fields=campos_hotel)

    motivo_rechazo = "RUT no corresponde a persona jurídica vigente"
    correo_minera = "contacto@mineranorte.example"
    usuario_minera, creado_minera = _asegurar_cuenta_convenio_demo(
        empresa, email=correo_minera, nombre="Rodrigo Silva", password=password
    )
    if creado_minera:
        usuarios_creados += 1

    cuerpo_minera = "77333444"
    rut_minera = f"{cuerpo_minera}-{digito_verificador(cuerpo_minera)}"
    rechazado = (
        Convenio.objects.filter(empresa=empresa, cliente_nombre="Minera Norte Ltda.").first()
        or Convenio.objects.filter(empresa=empresa, cliente_rut=rut_minera).first()
        or Convenio.objects.filter(empresa=empresa, usuario=usuario_minera).first()
    )
    if rechazado is None:
        rechazado = Convenio.objects.create(
            empresa=empresa,
            cliente_nombre="Minera Norte Ltda.",
            cliente_rut=rut_minera,
            direccion="Av. Providencia 2100, Providencia",
            encargado_nombre="Rodrigo Silva",
            encargado_telefono="+56900020102",
            contacto_correo=correo_minera,
            correos_autorizados=[correo_minera],
            viajes_estimados_mes=20,
            estado=EstadoConvenio.RECHAZADO,
            motivo_rechazo=motivo_rechazo,
            revisado_por=administrador,
            revisado_en=timezone.now(),
            usuario=usuario_minera,
        )
    else:
        campos_rech = []
        if rechazado.usuario_id != usuario_minera.pk:
            rechazado.usuario = usuario_minera
            campos_rech.append("usuario")
        if rechazado.contacto_correo != correo_minera:
            rechazado.contacto_correo = correo_minera
            campos_rech.append("contacto_correo")
        correos_rech = list(rechazado.correos_autorizados or [])
        if correo_minera not in [c.lower() for c in correos_rech]:
            rechazado.correos_autorizados = [correo_minera, *correos_rech]
            campos_rech.append("correos_autorizados")
        if rechazado.estado != EstadoConvenio.RECHAZADO or rechazado.motivo_rechazo != motivo_rechazo:
            rechazado.estado = EstadoConvenio.RECHAZADO
            rechazado.motivo_rechazo = motivo_rechazo
            rechazado.revisado_por = administrador
            rechazado.revisado_en = rechazado.revisado_en or timezone.now()
            campos_rech.extend(["estado", "motivo_rechazo", "revisado_por", "revisado_en"])
        if campos_rech:
            rechazado.save(update_fields=campos_rech)

    if administrador is None:
        return usuarios_creados

    aprobado = Convenio.objects.filter(
        empresa=empresa, cliente_nombre="Minera Demo 1 S.A.", estado=EstadoConvenio.APROBADO
    ).first()
    if (
        aprobado is not None
        and not Auditoria.objects.filter(entidad=Entidad.CONVENIO, entidad_id=aprobado.pk).exists()
    ):
        auditoria.registrar(
            usuario=administrador,
            entidad=Entidad.CONVENIO,
            entidad_id=aprobado.pk,
            accion="APROBACION",
            datos_previos={"estado": EstadoConvenio.EN_REVISION},
        )

    if (
        rechazado is not None
        and not Auditoria.objects.filter(entidad=Entidad.CONVENIO, entidad_id=rechazado.pk).exists()
    ):
        auditoria.registrar(
            usuario=administrador,
            entidad=Entidad.CONVENIO,
            entidad_id=rechazado.pk,
            accion="RECHAZO",
            motivo=motivo_rechazo,
            datos_previos={"estado": EstadoConvenio.EN_REVISION},
        )
    return usuarios_creados


def asegurar_cancelaciones_y_contingencia_demo(empresa, conductores: list[Conductor]) -> int:
    """Asegura cancelaciones variadas (PASAJERO y DESPACHADOR) y 2 reservas CONTINGENCIA."""
    if empresa.slug != "transportes-andes" or not conductores:
        return 0
    despachador = despachador_demo(empresa)
    geocodificador = GeocodificadorDemo()
    ahora = timezone.now().replace(second=0, microsecond=0)
    creados = 0

    if not Viaje.objects.filter(
        empresa=empresa, estado=E.CANCELADO, origen_cancelacion=OrigenCancelacion.PASAJERO
    ).exists():
        viaje_canc = servicios.crear_viaje(
            empresa=empresa,
            datos={
                "pasajero": {"nombre": "Lucía Paredes", "telefono": "+56900040011"},
                "convenio": None,
                "sentido": Sentido.URBANO,
                "origen_dir": DIRECCIONES[0],
                "destino_dir": DIRECCIONES[2],
                "recogida_en": ahora + timedelta(hours=3),
                "tarifa": 14000,
                "vuelo": None,
            },
            canal=Canal.WEB,
            estado_inicial=E.SOLICITADO,
            actor=Actor.PASAJERO,
            usuario=None,
            geocodificador=geocodificador,
            validar_futuro=False,
        )
        estados.transicionar(
            viaje_canc,
            E.CANCELADO,
            actor=Actor.PASAJERO,
            motivo_cancelacion="El pasajero canceló su viaje desde el portal.",
            origen_cancelacion=OrigenCancelacion.PASAJERO,
        )
        creados += 1

    if not Viaje.objects.filter(
        empresa=empresa, estado=E.CANCELADO, origen_cancelacion=OrigenCancelacion.DESPACHADOR
    ).exists():
        viaje_canc_d = servicios.crear_viaje(
            empresa=empresa,
            datos={
                "pasajero": {"nombre": "Andrés Bustos", "telefono": "+56900040012"},
                "convenio": None,
                "sentido": Sentido.URBANO,
                "origen_dir": DIRECCIONES[1],
                "destino_dir": DIRECCIONES[3],
                "recogida_en": ahora + timedelta(hours=4),
                "tarifa": 16000,
                "vuelo": None,
            },
            canal=Canal.TELEFONO,
            estado_inicial=E.SOLICITADO,
            actor=Actor.DESPACHADOR,
            usuario=despachador,
            geocodificador=geocodificador,
            validar_futuro=False,
        )
        servicios.cancelar_viaje(
            viaje_canc_d,
            motivo="Pasajero solicitó anulación telefónica por cambio de itinerario.",
            usuario=despachador,
        )
        creados += 1

    specs_contingencia = (
        (
            "MAN-001",
            "Jorge Valdés",
            "+56900040021",
            AEROPUERTO,
            DIRECCIONES[1],
            Sentido.DESDE_AEROPUERTO,
            22000,
            MetodoPago.EFECTIVO,
            90,
        ),
        (
            "MAN-002",
            "Elena Rojas",
            "+56900040022",
            DIRECCIONES[2],
            AEROPUERTO,
            Sentido.HACIA_AEROPUERTO,
            18000,
            MetodoPago.TARJETA,
            150,
        ),
    )
    conductor_cont = conductores[0]
    for folio, nombre_p, fono_p, orig, dest, sent, monto, metodo, hace_min in specs_contingencia:
        if Viaje.objects.filter(empresa=empresa, folio_contingencia=folio).exists():
            continue
        recogida = ahora - timedelta(minutes=hace_min)
        fin = recogida + timedelta(minutes=30)
        contingencia.crear(
            empresa,
            {
                "folio": folio,
                "pasajero": {"nombre": nombre_p, "telefono": fono_p},
                "sentido": sent,
                "origen_dir": orig,
                "destino_dir": dest,
                "recogida_en": recogida,
                "resultado": E.FINALIZADO,
                "conductor": conductor_cont.pk,
                "termino_en": fin,
                "metodo": metodo,
                "monto": monto,
            },
            usuario=despachador,
            geocodificador=geocodificador,
        )
        creados += 1

    return creados
