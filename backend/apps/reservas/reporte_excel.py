"""CC-28 (HU-88, DC-96, DC-104): Excel «Traslados y caja» desde Reportes.

Hojas a elegir: Traslados, Detalle de cobro, Cierres de caja, Resumen y Tarifas usadas (esta última desmarcada
por defecto). Con los filtros de Reportes y hasta 31 días: un periodo mayor se rechaza (DC-96).

- Traslados, Detalle de cobro y Resumen: las reservas con recogida en el periodo, como el Historial. Los
  montos y el Resumen, solo de las finalizadas.
- Cierres de caja: los cierres hechos en el periodo (no se filtran por convenio).
- Tarifas usadas: las versiones que cotizaron esos viajes y las vigentes durante el periodo.

Fechas como fecha real en hora de Santiago, montos enteros con formato `"$"#,##0`, encabezado congelado,
autofiltro y fila de totales. `write_only` para no tener el libro entero en memoria. Del pasajero, solo el
nombre (Ley 19.628 / 21.719): sin teléfono, correo ni RUT. El RUT del convenio sí, como en Facturación.
"""

import io
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, time, timedelta

from django.db.models import Prefetch
from django.http import HttpResponse
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from rest_framework import serializers

from apps.cuentas.models import Usuario
from apps.flota import caja_tarifa
from apps.flota.models import CierreCaja
from apps.tarifas.models import (
    AjusteConductor,
    AplicaRecargo,
    Comuna,
    EstadoVersion,
    Formula,
    FuenteKm,
    ModoPeajes,
    PagaPeajes,
    PoliticaCobro,
    PoliticaPeajes,
    PrecioFijo,
    Recargo,
    ReembolsoPeajes,
    Regla,
    TipoRecargo,
    VersionTarifa,
)

from . import contra_tarifa
from .models import (
    AplicadoPor,
    Canal,
    EstadoCotizacion,
    EstadoLinea,
    EstadoViaje,
    LineaCobro,
    MetodoPago,
    TipoLinea,
)
from .precio_pasajero import formula_publica
from .reportes import (
    ANULACION,
    CIERRE,
    PARAMETROS,
    TEXTO_FORZADO,
    ParametrosSerializer,
    _forzado,
    _VistaReporte,
)
from .reportes import _por_recogida as por_recogida

MAXIMO_DIAS = 31
HOJAS = {
    "traslados": "Traslados",
    "detalle": "Detalle de cobro",
    "cierres": "Cierres de caja",
    "resumen": "Resumen",
    "tarifas": "Tarifas usadas",
}
POR_DEFECTO = ["traslados", "detalle", "cierres", "resumen"]
TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
FORMATOS = {
    "pesos": '"$"#,##0',
    "entero": "0",
    "decimal": "0.0",
    "fecha": "dd-mm-yyyy",
    "fecha_hora": "dd-mm-yyyy hh:mm",
}
NEGRITA = Font(bold=True)


class ParametrosExcelSerializer(ParametrosSerializer):
    hojas = serializers.MultipleChoiceField(choices=list(HOJAS), required=False)

    def validate(self, datos):
        datos = super().validate(datos)
        if (datos["hasta"] - datos["desde"]).days + 1 > MAXIMO_DIAS:
            mensaje = f"El Excel abarca hasta {MAXIMO_DIAS} días. Elige un periodo más corto."
            raise serializers.ValidationError({"hasta": [mensaje]})
        elegidas = datos.get("hojas") or POR_DEFECTO
        datos["hojas"] = [clave for clave in HOJAS if clave in elegidas]
        return datos


# --- Escritura ---------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Col:
    titulo: str
    tipo: str = "texto"
    ancho: int = 14


def _celda(hoja, valor, tipo: str = "texto", negrita: bool = False) -> WriteOnlyCell:
    if isinstance(valor, datetime):
        valor = timezone.localtime(valor).replace(tzinfo=None)  # Excel no guarda la zona horaria
    celda = WriteOnlyCell(hoja, value=valor)
    if isinstance(valor, str):
        celda.data_type = "s"  # un texto que empieza con «=» no se vuelve fórmula
    elif valor is not None and tipo in FORMATOS:
        celda.number_format = FORMATOS[tipo]
    if negrita:
        celda.font = NEGRITA
    return celda


def _hoja(libro: Workbook, titulo: str, columnas: list[Col], filas, totales: list | None = None) -> None:
    hoja = libro.create_sheet(titulo)
    hoja.freeze_panes = "A2"
    for indice, columna in enumerate(columnas, start=1):
        hoja.column_dimensions[get_column_letter(indice)].width = columna.ancho
    hoja.append([_celda(hoja, c.titulo, negrita=True) for c in columnas])
    ultima = 1
    for fila in filas:
        hoja.append([_celda(hoja, valor, c.tipo) for valor, c in zip(fila, columnas, strict=True)])
        ultima += 1
    hoja.auto_filter.ref = f"A1:{get_column_letter(len(columnas))}{ultima}"
    if totales is not None:
        hoja.append(
            [_celda(hoja, valor, c.tipo, negrita=True) for valor, c in zip(totales, columnas, strict=True)]
        )


def _suma(filas: list[list], indice: int) -> int:
    return sum(fila[indice] for fila in filas if isinstance(fila[indice], int))


def _totales(filas: list[list], columnas: list[Col], etiqueta: str, sin_sumar=()) -> list:
    """La etiqueta en la primera columna y la suma de las columnas en pesos."""
    fila = [None] * len(columnas)
    fila[0] = etiqueta
    for indice, columna in enumerate(columnas):
        if columna.tipo == "pesos" and indice not in sin_sumar:
            fila[indice] = _suma(filas, indice)
    return fila


# --- Traslados ---------------------------------------------------------------------------------------------


def _viajes(empresa_id: int, filtros: dict):
    lineas = Prefetch("cotizacion__lineas", queryset=LineaCobro.objects.order_by("pk"))
    return (
        por_recogida(empresa_id, filtros)
        .select_related(
            "pasajero", "convenio", "conductor__usuario", "vehiculo", "pago", "cotizacion__version"
        )
        .prefetch_related(lineas)
        .annotate(cierre=_forzado(CIERRE), anulacion=_forzado(ANULACION))
        .order_by("recogida_en", "pk")
    )


@dataclass
class Traslado:
    """Un viaje con lo que necesitan las hojas Traslados y Resumen."""

    viaje: object
    cotizacion: object
    lineas: list
    cuenta: contra_tarifa.ContraTarifa | None
    cobrado: int | None


def _traslados(empresa_id: int, filtros: dict) -> list[Traslado]:
    datos = []
    for viaje in _viajes(empresa_id, filtros).iterator(chunk_size=500):
        cotizacion = getattr(viaje, "cotizacion", None)
        lineas = list(cotizacion.lineas.all()) if cotizacion else []
        pago = getattr(viaje, "pago", None)
        cobrado = pago.monto if pago else None
        cuenta = contra_tarifa.calcular(cotizacion, lineas, cobrado or 0)
        datos.append(Traslado(viaje, cotizacion, lineas, cuenta, cobrado))
    return datos


COLUMNAS_TRASLADOS = [
    Col("Reserva", "entero", 10),
    Col("Creada", "fecha_hora", 17),
    Col("Recogida", "fecha_hora", 17),
    Col("Fin", "fecha_hora", 17),
    Col("Estado", ancho=20),
    Col("Canal", ancho=14),
    Col("Pasajero", ancho=24),
    Col("Convenio", ancho=24),
    Col("Origen", ancho=34),
    Col("Destino", ancho=34),
    Col("Comuna de origen", ancho=18),
    Col("Comuna de destino", ancho=18),
    Col("Km estimados", "decimal", 12),
    Col("Minutos estimados", "entero", 12),
    Col("Km reales", "decimal", 12),
    Col("Minutos reales", "entero", 12),
    Col("Conductor", ancho=22),
    Col("Vehículo", ancho=11),
    Col("Turno", "entero", 9),
    Col("Versión de tarifa", "entero", 11),
    Col("Origen del precio", ancho=20),
    Col("Regla o precio por ruta", ancho=30),
    Col("Estado del precio", ancho=14),
    Col("Precio base", "pesos", 13),
    Col("Recargos", "pesos", 12),
    Col("Descuento", "pesos", 12),
    Col("Redondeo", "pesos", 11),
    Col("Según tarifa", "pesos", 13),
    Col("Peajes", "pesos", 11),
    Col("Ajustes aplicados", "pesos", 13),
    Col("Ajustes pendientes", "pesos", 13),
    Col("Cobrado", "pesos", 13),
    Col("Método de pago", ancho=16),
    Col("Diferencia con la tarifa", "pesos", 14),
    Col("Diferencia sin motivo", "pesos", 14),
    Col("Cierre o anulación forzada", ancho=20),
]


def _km(metros) -> float | None:
    return round(metros / 1000, 1) if metros is not None else None


def _fila_traslado(t: Traslado, comunas: dict) -> list:
    viaje, cotizacion, cuenta = t.viaje, t.cotizacion, t.cuenta
    pago = getattr(viaje, "pago", None)
    reales = cotizacion is not None and cotizacion.fuente_km == FuenteKm.GPS
    con_precio = cotizacion is not None and cotizacion.estado != EstadoCotizacion.POR_CALCULAR
    forzado = TEXTO_FORZADO[CIERRE] if viaje.cierre else TEXTO_FORZADO[ANULACION] if viaje.anulacion else None
    return [
        viaje.pk,
        viaje.creado_en,
        viaje.recogida_en,
        pago.registrado_en if pago else None,
        EstadoViaje(viaje.estado).label,
        Canal(viaje.canal).label,
        viaje.pasajero.nombre,
        viaje.convenio.cliente_nombre if viaje.convenio else None,
        viaje.origen_dir,
        viaje.destino_dir,
        comunas.get(cotizacion.origen_comuna) if cotizacion else None,
        comunas.get(cotizacion.destino_comuna) if cotizacion else None,
        float(viaje.km_estimados) if viaje.km_estimados is not None else None,
        viaje.minutos_estimados,
        _km(cotizacion.metros) if reales else None,
        cotizacion.minutos if reales else None,
        viaje.conductor.usuario.nombre if viaje.conductor else None,
        viaje.vehiculo.patente if viaje.vehiculo else None,
        viaje.turno_id,
        cotizacion.version.numero if cotizacion and cotizacion.version else None,
        contra_tarifa.origen_del_precio(cotizacion),
        (cotizacion.nombre or None) if cotizacion else None,
        EstadoCotizacion(cotizacion.estado).label if cotizacion else None,
        cotizacion.base if con_precio else None,
        cotizacion.recargos + cuenta.recargos_conductor if cuenta else None,
        -cotizacion.descuento if con_precio else None,
        cotizacion.redondeo if con_precio else None,
        cuenta.segun_tarifa if cuenta else None,
        cuenta.peajes if cuenta else None,
        cuenta.ajustes if cuenta else None,
        cuenta.ajustes_pendientes if cuenta else None,
        t.cobrado,
        MetodoPago(pago.metodo).label if pago else None,
        cuenta.diferencia if cuenta and pago else None,
        cuenta.sin_motivo if cuenta and pago else None,
        forzado,
    ]


def _hoja_traslados(libro, traslados: list[Traslado]) -> None:
    comunas = dict(Comuna.objects.values_list("codigo", "nombre"))
    filas = [_fila_traslado(t, comunas) for t in traslados]
    totales = _totales(filas, COLUMNAS_TRASLADOS, f"Total, {len(filas)} reservas")
    _hoja(libro, HOJAS["traslados"], COLUMNAS_TRASLADOS, filas, totales)


# --- Detalle de cobro --------------------------------------------------------------------------------------

COLUMNAS_DETALLE = [
    Col("Reserva", "entero", 10),
    Col("Tipo", ancho=13),
    Col("Concepto", ancho=32),
    Col("Cantidad", "entero", 10),
    Col("Monto", "pesos", 12),
    Col("Aplicado por", ancho=13),
    Col("Motivo", ancho=30),
    Col("Comprobante", ancho=13),
    Col("Estado", ancho=22),
    Col("Resuelto por", ancho=22),
    Col("Resuelto", "fecha_hora", 17),
    Col("Motivo de la resolución", ancho=30),
]


def _hoja_detalle(libro, traslados: list[Traslado]) -> None:
    filas = []
    aplicado = 0
    resolutores = {}
    ids = {linea.resuelto_por_id for t in traslados for linea in t.lineas if linea.resuelto_por_id}
    if ids:
        resolutores = dict(Usuario.objects.filter(pk__in=ids).values_list("pk", "nombre"))
    for t in traslados:
        for linea in t.lineas:
            if linea.estado == EstadoLinea.APLICADO:
                aplicado += linea.monto
            filas.append(
                [
                    t.viaje.pk,
                    TipoLinea(linea.tipo).label,
                    linea.concepto,
                    linea.cantidad,
                    linea.monto,
                    AplicadoPor(linea.aplicado_por).label,
                    linea.motivo,
                    "Sí" if linea.comprobante else "No",
                    EstadoLinea(linea.estado).label,
                    resolutores.get(linea.resuelto_por_id),
                    linea.resuelto_en,
                    linea.motivo_resolucion,
                ]
            )
    totales = [None] * len(COLUMNAS_DETALLE)
    totales[0], totales[4] = "Total aplicado", aplicado
    _hoja(libro, HOJAS["detalle"], COLUMNAS_DETALLE, filas, totales)


# --- Cierres de caja ---------------------------------------------------------------------------------------

COLUMNAS_CIERRES = [
    Col("Cierre", "fecha_hora", 17),
    Col("Conductor", ancho=22),
    Col("Vehículo", ancho=11),
    Col("Turno", "entero", 9),
    Col("Inicio del turno", "fecha_hora", 17),
    Col("Término del turno", "fecha_hora", 17),
    Col("Debía cobrar", "pesos", 13),
    Col("Registrado", "pesos", 13),
    Col("Ajustes", "pesos", 12),
    Col("Peajes", "pesos", 12),
    Col("Reembolso de peajes", "pesos", 13),
    Col("A rendir", "pesos", 13),
    Col("Rendido", "pesos", 13),
    Col("Diferencia", "pesos", 12),
    Col("Diferencia con la tarifa", "pesos", 14),
    Col("Observación", ancho=30),
    Col("Responsable", ancho=22),
]


def _rango(filtros: dict) -> tuple[datetime, datetime]:
    zona = timezone.get_current_timezone()
    inicio = datetime.combine(filtros["desde"], time.min, tzinfo=zona)
    return inicio, datetime.combine(filtros["hasta"] + timedelta(days=1), time.min, tzinfo=zona)


def _hoja_cierres(libro, empresa_id: int, filtros: dict) -> None:
    inicio, fin = _rango(filtros)
    cierres = CierreCaja.objects.filter(
        turno__conductor__usuario__empresa_id=empresa_id, fecha_cierre__gte=inicio, fecha_cierre__lt=fin
    ).select_related("turno__conductor__usuario", "turno__vehiculo", "responsable")
    if "conductor" in filtros:
        cierres = cierres.filter(turno__conductor_id=filtros["conductor"])
    filas = []
    for cierre in cierres.order_by("fecha_cierre", "pk"):
        turno = cierre.turno
        tarifa = caja_tarifa.resumen(turno.pk)
        con_tarifa = tarifa["con_tarifa"] > 0
        filas.append(
            [
                cierre.fecha_cierre,
                turno.conductor.usuario.nombre,
                turno.vehiculo.patente if turno.vehiculo else None,
                turno.pk,
                turno.hora_inicio,
                turno.hora_termino,
                cierre.debia_cobrar,
                cierre.monto_registrado,
                tarifa["ajustes"] if con_tarifa else None,
                tarifa["peajes_pasajero"] if con_tarifa else None,
                cierre.reembolso_peajes,
                cierre.monto_registrado - cierre.reembolso_peajes,
                cierre.monto_rendido,
                cierre.diferencia,
                cierre.diferencia_tarifa,
                cierre.observacion,
                cierre.responsable.nombre,
            ]
        )
    totales = _totales(filas, COLUMNAS_CIERRES, f"Total, {len(filas)} cierres")
    _hoja(libro, HOJAS["cierres"], COLUMNAS_CIERRES, filas, totales)


# --- Resumen -----------------------------------------------------------------------------------------------

COLUMNAS_RESUMEN = [
    Col("Agrupación", ancho=18),
    Col("Valor", "fecha", 34),  # el día va como fecha real; los demás valores son texto
    Col("Viajes", "entero", 9),
    Col("Según tarifa", "pesos", 14),
    Col("Peajes", "pesos", 12),
    Col("Ajustes con motivo", "pesos", 14),
    Col("Cobrado", "pesos", 14),
    Col("Diferencia sin motivo", "pesos", 14),
]


def _cero() -> list:
    return [0, 0, 0, 0, 0, 0]


def _acumular(montos: list, t: Traslado) -> None:
    montos[0] += 1
    if t.cuenta:
        montos[1] += t.cuenta.segun_tarifa
        montos[2] += t.cuenta.peajes
        montos[3] += t.cuenta.ajustes
        montos[5] += t.cuenta.sin_motivo
    montos[4] += t.cobrado


def _hoja_resumen(libro, traslados: list[Traslado]) -> None:
    grupos = {
        "Día": defaultdict(_cero),
        "Conductor": defaultdict(_cero),
        "Método de pago": defaultdict(_cero),
        "Convenio": defaultdict(_cero),
        "Origen del precio": defaultdict(_cero),
    }
    total = _cero()
    for t in traslados:
        viaje = t.viaje
        if viaje.estado != EstadoViaje.FINALIZADO or t.cobrado is None:
            continue
        convenio = viaje.convenio
        claves = {
            "Día": timezone.localtime(viaje.recogida_en).date(),
            "Conductor": viaje.conductor.usuario.nombre if viaje.conductor else "Sin conductor",
            "Método de pago": MetodoPago(viaje.pago.metodo).label,
            "Convenio": f"{convenio.cliente_nombre} ({convenio.cliente_rut})" if convenio else "Sin convenio",
            "Origen del precio": contra_tarifa.origen_del_precio(t.cotizacion),
        }
        for grupo, clave in claves.items():
            _acumular(grupos[grupo][clave], t)
        _acumular(total, t)
    filas = []
    for grupo, valores in grupos.items():
        for clave in sorted(valores, key=lambda c: (isinstance(c, str), str(c))):
            filas.append([grupo, clave, *valores[clave]])
    _hoja(libro, HOJAS["resumen"], COLUMNAS_RESUMEN, filas, ["Total del período", None, *total])


# --- Tarifas usadas ----------------------------------------------------------------------------------------

COLUMNAS_TARIFAS = [
    Col("Versión", "entero", 9),
    Col("Vigente desde", "fecha_hora", 17),
    Col("Elemento", ancho=20),
    Col("Nombre", ancho=32),
    Col("Detalle", ancho=60),
    Col("Monto", "pesos", 12),
]


def _versiones(empresa_id: int, filtros: dict, traslados: list[Traslado]) -> list[VersionTarifa]:
    inicio, fin = _rango(filtros)
    publicadas = list(
        VersionTarifa.objects.filter(
            empresa_id=empresa_id,
            estado__in=[EstadoVersion.VIGENTE, EstadoVersion.ARCHIVADA],
            vigente_desde__lt=fin,
        ).order_by("vigente_desde", "numero")
    )
    usadas = {t.cotizacion.version_id for t in traslados if t.cotizacion and t.cotizacion.version_id}
    anteriores = [v for v in publicadas if v.vigente_desde < inicio]
    elegidas = {v.pk for v in publicadas if v.vigente_desde >= inicio} | usadas
    if anteriores:
        elegidas.add(anteriores[-1].pk)
    return list(VersionTarifa.objects.filter(empresa_id=empresa_id, pk__in=elegidas).order_by("numero"))


def _lugar(comuna, zona) -> str:
    return comuna.nombre if comuna else f"Zona {zona.nombre}" if zona else "—"


def _texto_regla(regla: Regla) -> str:
    texto = Formula(regla.formula).label
    p = regla.parametros or {}
    publica = formula_publica(regla)
    if publica:
        texto += f": {publica}"
    elif regla.formula == Formula.HEREDADA and "porcentaje" in p:
        texto += f" ({p['porcentaje']:+d} %)"
    partes = [texto]
    if regla.condiciones:
        partes.append(f"{len(regla.condiciones)} condición(es)")
    if regla.pasa_sobre_precios_fijos:
        partes.append("tiene prioridad sobre los precios por ruta")
    if not regla.activa:
        partes.append("inactiva")
    return " · ".join(partes)


def _filas_version(version: VersionTarifa) -> list[list]:
    base = [version.numero, version.vigente_desde]
    filas = []
    cobro = PoliticaCobro.objects.filter(version=version).first()
    if cobro:
        detalle = (
            f"Km: {FuenteKm(cobro.fuente_km).label.lower()} · {AjusteConductor(cobro.ajuste_conductor).label}"
            f" (tope sin aprobación ${cobro.tope_ajuste:,}) · precio al pasajero: "
            f"{'se muestra' if cobro.mostrar_precio_pasajero else 'no se muestra'}"
        ).replace(",", ".")
        filas.append([*base, "Cobro del conductor", "Configuración de cobro", detalle, None])
    peajes = PoliticaPeajes.objects.filter(version=version).first()
    if peajes:
        detalle = f"{ModoPeajes(peajes.modo).label} · los paga {PagaPeajes(peajes.paga).label.lower()}"
        if peajes.paga == PagaPeajes.EMPRESA:
            detalle += f" · {ReembolsoPeajes(peajes.reembolso).label.lower()}"
        filas.append([*base, "Peajes", "Configuración de peajes", detalle, peajes.monto_fijo])
    precios = PrecioFijo.objects.filter(version=version).select_related(
        "origen_comuna", "origen_zona", "destino_comuna", "destino_zona", "categoria"
    )
    for precio in precios:
        desde = _lugar(precio.origen_comuna, precio.origen_zona)
        nombre = f"{desde} → {_lugar(precio.destino_comuna, precio.destino_zona)}"
        detalle = "Ambos sentidos" if precio.ambos_sentidos else "Solo en ese sentido"
        detalle += f" · {precio.categoria.nombre if precio.categoria else 'Todos los vehículos'}"
        filas.append([*base, "Precio por ruta", nombre, detalle, precio.precio])
    for regla in Regla.objects.filter(version=version).order_by("es_general", "orden", "pk"):
        nombre = f"{regla.nombre} (general)" if regla.es_general else regla.nombre
        monto = (regla.parametros or {}).get("precio") if regla.formula == Formula.FIJO else None
        filas.append([*base, "Regla", nombre, _texto_regla(regla), monto])
    for recargo in Recargo.objects.filter(version=version).order_by("orden", "pk"):
        porcentaje = recargo.tipo == TipoRecargo.PORCENTAJE
        detalle = f"{TipoRecargo(recargo.tipo).label}{f' ({recargo.valor} %)' if porcentaje else ''}"
        detalle += f" · lo aplica: {AplicaRecargo(recargo.aplica).label.lower()}"
        if not recargo.activo:
            detalle += " · inactivo"
        monto = None if porcentaje or recargo.tipo == TipoRecargo.COSTO_REAL else recargo.valor
        filas.append([*base, "Recargo", recargo.nombre, detalle, monto])
    return filas


def _hoja_tarifas(libro, empresa_id: int, filtros: dict, traslados: list[Traslado]) -> None:
    filas = [
        fila for version in _versiones(empresa_id, filtros, traslados) for fila in _filas_version(version)
    ]
    _hoja(libro, HOJAS["tarifas"], COLUMNAS_TARIFAS, filas)


# --- Libro y vista -----------------------------------------------------------------------------------------


def armar_excel(empresa_id: int, filtros: dict, hojas: list[str]) -> bytes:
    libro = Workbook(write_only=True)
    necesita_viajes = {"traslados", "detalle", "resumen", "tarifas"} & set(hojas)
    traslados = _traslados(empresa_id, filtros) if necesita_viajes else []
    for clave in hojas:
        if clave == "traslados":
            _hoja_traslados(libro, traslados)
        elif clave == "detalle":
            _hoja_detalle(libro, traslados)
        elif clave == "cierres":
            _hoja_cierres(libro, empresa_id, filtros)
        elif clave == "resumen":
            _hoja_resumen(libro, traslados)
        else:
            _hoja_tarifas(libro, empresa_id, filtros, traslados)
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


def nombre_archivo(filtros: dict) -> str:
    return f"flotaagil-traslados-{filtros['desde'].isoformat()}_{filtros['hasta'].isoformat()}.xlsx"


class ReporteExcelView(_VistaReporte):
    @extend_schema(
        tags=["reportes"],
        summary="Exportar traslados y caja a Excel",
        parameters=[
            *PARAMETROS,
            OpenApiParameter(
                "hojas",
                str,
                many=True,
                explode=True,
                enum=list(HOJAS),
                description="Hojas del libro. Sin indicar: todas menos «tarifas».",
            ),
        ],
        responses={(200, TIPO_XLSX): OpenApiTypes.BINARY},
        description=f"Hasta {MAXIMO_DIAS} días (DC-96). Del pasajero, solo el nombre.",
    )
    def get(self, request):
        entrada = ParametrosExcelSerializer(data=request.query_params)
        entrada.is_valid(raise_exception=True)
        filtros = entrada.validated_data
        contenido = armar_excel(request.user.empresa_id, filtros, filtros["hojas"])
        respuesta = HttpResponse(contenido, content_type=TIPO_XLSX)
        respuesta["Content-Disposition"] = f'attachment; filename="{nombre_archivo(filtros)}"'
        return respuesta
