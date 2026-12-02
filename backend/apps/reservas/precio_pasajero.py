"""CC-28 (HU-85, DC-103): lo que ve el pasajero de su precio, si la empresa lo activa.

El interruptor es `PoliticaCobro.mostrar_precio_pasajero` de la versión vigente y vale igual para todos los
canales (formulario público, portal con cuenta y convenios). Apagado, el pasajero nunca ve montos. Encendido:

- TOTAL: el precio está fijo; se muestra el total y las líneas visibles para el pasajero.
- ESTIMADO: el monto puede cambiar. Con los km del GPS se muestra la tarifa en palabras
  («$1.500 + $700 por km») y que el monto final se calcula al terminar. Una reserva aún sin confirmar
  (formulario público) muestra el monto calculado como estimado: queda fijo al confirmarla.
- POR_CONFIRMAR: faltan datos (km del despachador, comuna o coordenadas); el monto se informa al fijarlo.

Nunca se muestra como definitivo un monto que puede cambiar.
"""

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.tarifas import versiones
from apps.tarifas.calculo import Regla
from apps.tarifas.models import PoliticaCobro

from .cotizacion import _cobro_esperado
from .models import CotizacionViaje, EstadoCotizacion, EstadoLinea, Viaje

TOTAL, ESTIMADO, POR_CONFIRMAR = "TOTAL", "ESTIMADO", "POR_CONFIRMAR"

NOTAS = {
    "gps": "El monto final se calcula al terminar el viaje, con los km recorridos.",
    "sin_confirmar": "Queda fijo cuando confirmes tu reserva.",
    POR_CONFIRMAR: "Te informaremos el monto cuando la empresa revise la ruta.",
}


def pesos(monto: int) -> str:
    return f"${monto:,}".replace(",", ".")


def formula_publica(regla: Regla) -> str:
    """La tarifa en palabras, para el pasajero. Solo las fórmulas que dependen de km o minutos."""
    p = regla.parametros or {}
    if regla.formula == "KM":
        texto = f"{pesos(p.get('banderazo', 0))} + {pesos(p.get('por_km', 0))} por km"
    elif regla.formula == "TIEMPO":
        texto = f"{pesos(p.get('banderazo', 0))} + {pesos(p.get('por_minuto', 0))} por minuto"
    elif regla.formula == "KM_TIEMPO":
        texto = (
            f"{pesos(p.get('banderazo', 0))} + {pesos(p.get('por_km', 0))} por km"
            f" + {pesos(p.get('por_minuto', 0))} por minuto"
        )
    elif regla.formula == "TRAMOS":
        tramos = p.get("tramos") or []
        partes = [
            f"{pesos(t.get('por_km', 0))} por km"
            + (f" hasta el km {t['hasta_km']}" if t.get("hasta_km") is not None else " desde ahí")
            for t in tramos
        ]
        texto = (
            " + ".join([pesos(p.get("banderazo", 0)), *partes]) if partes else pesos(p.get("banderazo", 0))
        )
    else:
        return ""
    if regla.minimo:
        texto += f" (mínimo {pesos(regla.minimo)})"
    return texto


class LineaPasajeroSerializer(serializers.Serializer):
    concepto = serializers.CharField()
    monto = serializers.IntegerField()


class PrecioPasajeroSerializer(serializers.Serializer):
    tipo = serializers.ChoiceField(
        choices=[TOTAL, ESTIMADO, POR_CONFIRMAR],
        help_text="TOTAL: fijo. ESTIMADO: puede cambiar (`tarifa` o `total`). POR_CONFIRMAR: sin monto.",
    )
    total = serializers.IntegerField(allow_null=True)
    tarifa = serializers.CharField(allow_null=True, help_text="La tarifa en palabras, si depende de los km")
    nombre = serializers.CharField()
    lineas = LineaPasajeroSerializer(many=True)
    nota = serializers.CharField()


class ConPrecioMixin:
    """Campo `precio` (DC-103) de un serializador de Viaje: null si la empresa no lo muestra."""

    @extend_schema_field(PrecioPasajeroSerializer(allow_null=True))
    def get_precio(self, viaje):
        cache = self.context.setdefault("mostrar_precio", {})
        if viaje.empresa_id not in cache:
            cache[viaje.empresa_id] = mostrar(viaje.empresa_id)
        return para_pasajero(viaje, mostrar_precio=cache[viaje.empresa_id])


def mostrar(empresa_id: int) -> bool:
    vigente = versiones.vigente(empresa_id)
    if vigente is None:
        return False
    return bool(
        PoliticaCobro.objects.filter(version=vigente)
        .values_list("mostrar_precio_pasajero", flat=True)
        .first()
    )


def para_pasajero(viaje: Viaje, *, mostrar_precio: bool | None = None) -> dict | None:
    """El precio como lo ve el pasajero, o None si la empresa no lo muestra (o el viaje no tiene tarifa)."""
    if not (mostrar(viaje.empresa_id) if mostrar_precio is None else mostrar_precio):
        return None
    cotizacion = CotizacionViaje.objects.filter(viaje=viaje).first()
    if cotizacion is None:
        return None
    lineas = [
        {"concepto": linea.concepto, "monto": linea.monto}
        for linea in cotizacion.lineas.filter(visible_pasajero=True, estado=EstadoLinea.APLICADO)
    ]
    nombre = cotizacion.nombre_publico or cotizacion.nombre
    if cotizacion.estado == EstadoCotizacion.FIJA:
        return {
            "tipo": TOTAL,
            "total": _cobro_esperado(cotizacion),
            "tarifa": None,
            "nombre": nombre,
            "lineas": lineas,
            "nota": "",
        }
    if cotizacion.tarifa_publica:
        return {
            "tipo": ESTIMADO,
            "total": None,
            "tarifa": cotizacion.tarifa_publica,
            "nombre": nombre,
            "lineas": [],
            "nota": NOTAS["gps"],
        }
    if cotizacion.estado == EstadoCotizacion.ESTIMADA:
        return {
            "tipo": ESTIMADO,
            "total": cotizacion.total_calculado,
            "tarifa": None,
            "nombre": nombre,
            "lineas": lineas,
            "nota": NOTAS["sin_confirmar"],
        }
    return {
        "tipo": POR_CONFIRMAR,
        "total": None,
        "tarifa": None,
        "nombre": "",
        "lineas": [],
        "nota": NOTAS[POR_CONFIRMAR],
    }


def texto_correo(viaje: Viaje) -> str:
    """Párrafo del correo con el precio; vacío si la empresa no lo muestra."""
    precio = para_pasajero(viaje)
    if precio is None:
        return ""
    if precio["tipo"] == TOTAL:
        detalle = ""
        if len(precio["lineas"]) > 1:
            detalle = "\n" + "\n".join(
                f"  {linea['concepto']}: {pesos(linea['monto'])}" for linea in precio["lineas"]
            )
        return f"\n\nTotal a pagar: {pesos(precio['total'])}.{detalle}"
    if precio["tipo"] == ESTIMADO and precio["tarifa"]:
        return f"\n\nPrecio estimado: {precio['tarifa']}. {precio['nota']}"
    if precio["tipo"] == ESTIMADO:
        return f"\n\nPrecio estimado: {pesos(precio['total'])}. {precio['nota']}"
    return f"\n\nPrecio por confirmar. {precio['nota']}"
