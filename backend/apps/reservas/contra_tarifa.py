"""CC-28 (HU-87, HU-88): un viaje finalizado contra su tarifa. Lo usan el cierre de caja y los reportes.

- según tarifa: el precio sin peajes, más los recargos que agregó el conductor (Mascota, por ejemplo);
- peajes: los que paga el pasajero (estimados o de costo real); si los paga la empresa no se cobran;
- debía cobrar: la suma de los dos; los ajustes (del conductor o del despacho, con motivo) van aparte;
- diferencia: lo cobrado menos lo que debía cobrarse; la parte que explican los ajustes es «con motivo» y el
  resto «sin motivo».

Un viaje sin cotización es anterior al módulo («Sin tarifa (anterior)») y uno «por calcular» aún no tiene
km: en los dos casos solo vale lo cobrado.
"""

from dataclasses import dataclass

from .models import AplicadoPor, CotizacionViaje, EstadoCotizacion, EstadoLinea, OrigenPrecio, TipoLinea

SIN_TARIFA = "Sin tarifa (anterior)"
POR_CALCULAR = "Por calcular"


@dataclass(frozen=True)
class ContraTarifa:
    segun_tarifa: int
    peajes: int
    debia: int
    ajustes: int
    ajustes_pendientes: int
    diferencia: int
    sin_motivo: int
    recargos_conductor: int
    peajes_conductor: int
    al_pasajero: bool


def calcular(cotizacion: CotizacionViaje | None, lineas, cobrado: int) -> ContraTarifa | None:
    """None sin cotización o «por calcular». `lineas` son las de la cotización (ya leídas)."""
    if cotizacion is None or cotizacion.estado == EstadoCotizacion.POR_CALCULAR:
        return None
    aplicadas = [linea for linea in lineas if linea.estado == EstadoLinea.APLICADO]

    def del_conductor(tipo: str) -> int:
        return sum(
            linea.monto
            for linea in aplicadas
            if linea.tipo == tipo and linea.aplicado_por == AplicadoPor.CONDUCTOR
        )

    peajes_conductor = del_conductor(TipoLinea.PEAJE)
    recargos_conductor = del_conductor(TipoLinea.RECARGO)
    al_pasajero = cotizacion.peajes_los_paga == "PASAJERO"
    peajes = (cotizacion.total_calculado - cotizacion.subtotal) + (peajes_conductor if al_pasajero else 0)
    segun_tarifa = cotizacion.subtotal + recargos_conductor
    debia = segun_tarifa + peajes
    ajustes = sum(linea.monto for linea in aplicadas if linea.tipo == TipoLinea.AJUSTE)
    pendientes = sum(
        linea.monto
        for linea in lineas
        if linea.tipo == TipoLinea.AJUSTE and linea.estado == EstadoLinea.PENDIENTE_APROBACION
    )
    diferencia = cobrado - debia
    return ContraTarifa(
        segun_tarifa=segun_tarifa,
        peajes=peajes,
        debia=debia,
        ajustes=ajustes,
        ajustes_pendientes=pendientes,
        diferencia=diferencia,
        sin_motivo=diferencia - ajustes,
        recargos_conductor=recargos_conductor,
        peajes_conductor=peajes_conductor,
        al_pasajero=al_pasajero,
    )


def origen_del_precio(cotizacion: CotizacionViaje | None) -> str:
    """Para agrupar: Precio fijo, Regla, Regla general, Manual, Por calcular o Sin tarifa (anterior)."""
    if cotizacion is None:
        return SIN_TARIFA
    if cotizacion.estado == EstadoCotizacion.POR_CALCULAR:
        return POR_CALCULAR
    return OrigenPrecio(cotizacion.origen).label if cotizacion.origen else POR_CALCULAR


def precio_desde(cotizacion: CotizacionViaje | None) -> str:
    """De dónde salió el precio, en una línea: «Precio fijo Aeropuerto → Providencia», «Regla «Noche»»…"""
    origen = origen_del_precio(cotizacion)
    if cotizacion is None or origen == POR_CALCULAR:
        return origen
    if cotizacion.origen == OrigenPrecio.PRECIO_FIJO:
        # Las cotizaciones ya fijadas guardan el nombre de su momento («Precio fijo …»): no se reescriben.
        nombre = cotizacion.nombre or "Precio por ruta"
        return nombre if nombre.startswith("Precio") else f"Precio por ruta {nombre}"
    if cotizacion.origen == OrigenPrecio.REGLA:
        return f"Regla «{cotizacion.nombre}»"
    if cotizacion.origen == OrigenPrecio.MANUAL:
        return "Precio manual"
    return origen
