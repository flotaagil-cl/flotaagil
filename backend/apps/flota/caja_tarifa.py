"""CC-28 (HU-87, DC-98, DC-101): el cierre de caja contra la tarifa.

Por turno, con los viajes finalizados que tienen precio guardado (COTIZACION_VIAJE):

- según tarifa: el precio sin peajes; peajes que pagaron los pasajeros (estimados o de costo real);
- debía cobrar: la suma de los dos; los ajustes del conductor o del despacho (con motivo) van aparte;
- diferencia contra la tarifa: lo cobrado menos lo que debía cobrarse; la parte que explican los ajustes es
  «con motivo» y el resto «sin motivo» (cobro de menos o de más sin explicación);
- reembolso de peajes: si los paga la empresa y se descuentan en la caja, lo que el conductor pagó se le
  descuenta de lo que debe rendir; si se pagan aparte, se informa y no se descuenta.

No se cierra con ajustes o peajes esperando aprobación ni con viajes «por calcular» (sin km): primero los
resuelve el despacho. KPI-05 sigue sobre lo rendido contra lo registrado (DC-101).
"""

from apps.reservas.models import (
    CotizacionViaje,
    EstadoCotizacion,
    EstadoLinea,
    EstadoViaje,
    MetodoPago,
    TipoLinea,
    Viaje,
)
from apps.tarifas.models import PoliticaPeajes, ReembolsoPeajes

DESCUENTO, APARTE, NO_APLICA = "DESCUENTO_EN_CAJA", "PAGO_APARTE", "NO_APLICA"


def _viajes(turno_id: int):
    return (
        Viaje.objects.filter(turno_id=turno_id, estado=EstadoViaje.FINALIZADO, pago__isnull=False)
        .select_related("pago")
        .order_by("pk")
    )


def resumen(turno_id: int) -> dict:
    """El desglose del turno contra la tarifa. Sin viajes con tarifa, `con_tarifa` es 0 y los montos 0."""
    viajes = list(_viajes(turno_id))
    cotizaciones = {
        c.viaje_id: c
        for c in CotizacionViaje.objects.filter(viaje__in=viajes)
        .prefetch_related("lineas")
        .select_related("version")
    }
    politicas = {
        p.version_id: p
        for p in PoliticaPeajes.objects.filter(version_id__in={c.version_id for c in cotizaciones.values()})
    }
    total = {
        "con_tarifa": 0,
        "segun_tarifa": 0,
        "peajes_pasajero": 0,
        "debia_cobrar": 0,
        "debia_efectivo": 0,
        "cobrado_con_tarifa": 0,
        "ajustes": 0,
        "diferencia_tarifa": 0,
        "sin_motivo": 0,
        "reembolso_peajes": 0,
        "reembolso": NO_APLICA,
        "ajustes_pendientes": 0,
        "viajes_sin_km": 0,
    }
    detalle_ajustes = []
    reembolsos = set()
    for viaje in viajes:
        cotizacion = cotizaciones.get(viaje.pk)
        if cotizacion is None:
            continue
        lineas = list(cotizacion.lineas.all())
        total["ajustes_pendientes"] += sum(
            1 for linea in lineas if linea.estado == EstadoLinea.PENDIENTE_APROBACION
        )
        if cotizacion.estado == EstadoCotizacion.POR_CALCULAR:
            total["viajes_sin_km"] += 1
            continue
        aplicadas = [linea for linea in lineas if linea.estado == EstadoLinea.APLICADO]
        peajes_conductor = sum(
            linea.monto
            for linea in aplicadas
            if linea.tipo == TipoLinea.PEAJE and linea.aplicado_por == "CONDUCTOR"
        )
        recargos_conductor = sum(
            linea.monto
            for linea in aplicadas
            if linea.tipo == TipoLinea.RECARGO and linea.aplicado_por == "CONDUCTOR"
        )
        ajustes = [linea for linea in aplicadas if linea.tipo == TipoLinea.AJUSTE]
        al_pasajero = cotizacion.peajes_los_paga == "PASAJERO"
        peajes_pasajero = (cotizacion.total_calculado - cotizacion.subtotal) + (
            peajes_conductor if al_pasajero else 0
        )
        segun_tarifa = cotizacion.subtotal + recargos_conductor
        debia = segun_tarifa + peajes_pasajero
        suma_ajustes = sum(linea.monto for linea in ajustes)
        diferencia = viaje.pago.monto - debia
        total["con_tarifa"] += 1
        total["segun_tarifa"] += segun_tarifa
        total["peajes_pasajero"] += peajes_pasajero
        total["debia_cobrar"] += debia
        if viaje.pago.metodo == MetodoPago.EFECTIVO:
            total["debia_efectivo"] += debia + suma_ajustes
        total["cobrado_con_tarifa"] += viaje.pago.monto
        total["ajustes"] += suma_ajustes
        total["diferencia_tarifa"] += diferencia
        total["sin_motivo"] += diferencia - suma_ajustes
        if not al_pasajero:
            politica = politicas.get(cotizacion.version_id)
            modo = politica.reembolso if politica else ReembolsoPeajes.DESCUENTO_EN_CAJA
            reembolsos.add(modo)
            # El conductor pagó los peajes de su bolsillo, cualquiera sea el método de pago del pasajero.
            total["reembolso_peajes"] += peajes_conductor + max(cotizacion.peajes, 0)
        detalle_ajustes += [
            {
                "viaje": viaje.pk,
                "linea": linea.pk,
                "concepto": linea.concepto,
                "monto": linea.monto,
                "aplicado_por": linea.aplicado_por,
                "tiene_comprobante": bool(linea.comprobante),
            }
            for linea in ajustes
        ]
    if reembolsos:
        total["reembolso"] = DESCUENTO if ReembolsoPeajes.DESCUENTO_EN_CAJA in reembolsos else APARTE
    total["ajustes_detalle"] = detalle_ajustes
    return total


def descuento_en_caja(datos: dict) -> int:
    """Lo que se descuenta de lo que debe rendir el conductor (solo con «se descuenta en la caja»)."""
    return datos["reembolso_peajes"] if datos["reembolso"] == DESCUENTO else 0


def bloqueo(datos: dict) -> tuple[str, str] | None:
    """(código, mensaje) si el turno aún no se puede cerrar por la tarifa, o None."""
    if datos["ajustes_pendientes"]:
        return (
            "ajustes_pendientes",
            f"Hay {datos['ajustes_pendientes']} ajuste(s) esperando aprobación: resuélvelos antes de cerrar "
            "la caja.",
        )
    if datos["viajes_sin_km"]:
        return (
            "viajes_sin_km",
            f"Hay {datos['viajes_sin_km']} viaje(s) sin km: ingrésalos en la reserva antes de cerrar "
            "la caja.",
        )
    return None
