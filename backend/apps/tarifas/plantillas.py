"""Pulido de Tarifas (DC-106): «Partir con una tarifa típica de aeropuerto».

Solo para una empresa sin tarifa publicada y con el borrador sin contenido propio. Llena el borrador con
valores sintéticos de ejemplo, todos editables, y no publica: el administrador revisa y publica cuando quiera.
"""

from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.aeropuerto.models import Geocerca
from apps.aeropuerto.zonas import NOMBRE_ZONA_SCL

from . import versiones
from .models import Comuna, PrecioFijo, Recargo, Regla, Zona
from .serializers import ResumenTarifasSerializer
from .views import CON_TARIFAS, ETIQUETA, resumen

# Providencia, Las Condes, Vitacura, Ñuñoa y Lo Barnechea.
ORIENTE = ["13123", "13114", "13132", "13120", "13115"]
SANTIAGO = "13101"
PUDAHUEL = "13124"
NOCHE = [{"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]}]


def aeropuerto(usuario) -> None:
    empresa_id = usuario.empresa_id
    if versiones.vigente(empresa_id) is not None:
        raise ValidationError({"detail": "La empresa ya tiene una tarifa publicada: edítala en el borrador."})
    borrador = versiones.obtener_borrador(usuario)
    if (
        Zona.objects.filter(version=borrador).exists()
        or PrecioFijo.objects.filter(version=borrador).exists()
        or Recargo.objects.filter(version=borrador).exists()
    ):
        raise ValidationError({"detail": "El borrador ya tiene zonas, rutas o recargos: no se reemplazan."})

    Regla.objects.filter(version=borrador, es_general=True).update(
        formula="KM_TIEMPO", parametros={"banderazo": 2000, "por_km": 800, "por_minuto": 150}, minimo=7000
    )
    geocerca = Geocerca.objects.filter(empresa_id=empresa_id, nombre=NOMBRE_ZONA_SCL).first()
    comunas = {c.codigo: c for c in Comuna.objects.filter(codigo__in=[*ORIENTE, SANTIAGO, PUDAHUEL])}
    if geocerca is not None:
        zona_aeropuerto = Zona.objects.create(
            version=borrador, nombre="Aeropuerto", tipo="AREA", geocerca=geocerca
        )
    else:  # sin el área del aeropuerto dibujada, la comuna donde está (Pudahuel)
        zona_aeropuerto = Zona.objects.create(version=borrador, nombre="Aeropuerto", tipo="COMUNAS")
        zona_aeropuerto.comunas.set([comunas[PUDAHUEL]] if PUDAHUEL in comunas else [])
    if any(c in comunas for c in ORIENTE):
        oriente = Zona.objects.create(version=borrador, nombre="Oriente", tipo="COMUNAS")
        oriente.comunas.set([comunas[c] for c in ORIENTE if c in comunas])
        PrecioFijo.objects.create(
            version=borrador, origen_zona=zona_aeropuerto, destino_zona=oriente, precio=25000
        )
        if SANTIAGO in comunas:
            PrecioFijo.objects.create(
                version=borrador, origen_zona=zona_aeropuerto, destino_comuna=comunas[SANTIAGO], precio=20000
            )
    recargos = [
        {
            "nombre": "Nocturno",
            "tipo": "PORCENTAJE",
            "valor": 20,
            "aplica": "AUTOMATICO",
            "condiciones": NOCHE,
            "tope": 5000,
        },
        {
            "nombre": "Retiro en aeropuerto",
            "tipo": "FIJO",
            "valor": 3000,
            "aplica": "AUTOMATICO",
            "condiciones": [{"dato": "origen_zona", "operador": "es", "valor": "Aeropuerto"}],
        },
        {
            "nombre": "Maleta extra",
            "tipo": "POR_UNIDAD",
            "unidad": "MALETAS",
            "cantidad_incluida": 2,
            "valor": 1000,
            "aplica": "AUTOMATICO",
        },
        {"nombre": "Mascota", "tipo": "FIJO", "valor": 2000, "aplica": "CONDUCTOR"},
        {"nombre": "Silla de niño", "tipo": "FIJO", "valor": 2000, "aplica": "DESPACHO"},
    ]
    for orden, datos in enumerate(recargos):
        Recargo.objects.create(version=borrador, orden=orden, **datos)
    versiones.auditar(usuario, borrador, "PLANTILLA_AEROPUERTO")


@extend_schema(tags=ETIQUETA)
class PlantillaView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Llenar el borrador con una tarifa típica de aeropuerto (sin tarifa publicada; auditado)",
        request=None,
        responses=ResumenTarifasSerializer,
    )
    def post(self, request):
        aeropuerto(request.user)
        return Response(resumen(request.user))
