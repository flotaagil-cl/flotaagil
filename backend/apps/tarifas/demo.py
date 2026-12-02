"""CC-28 (HU-84): tarifa sintética para desarrollo y capturas. Solo en Transportes Andes; Pacífico queda sin
tarifa para mostrar ese estado.

Publica la versión 1 (regla general por km y minuto, zonas, precios fijos desde el aeropuerto, recargos y
reglas) y deja un borrador con un cambio, para ver «Borrador · 1 cambio sin publicar». Idempotente: si la
empresa ya tiene alguna versión, no hace nada. Las zonas por comunas se omiten si el catálogo de comunas está
vacío (se carga con `cargar_comunas`).
"""

from apps.aeropuerto.models import Geocerca
from apps.aeropuerto.zonas import NOMBRE_ZONA_SCL
from apps.cuentas.models import Rol, Usuario

from . import publicacion, versiones
from .models import Comuna, PoliticaCobro, PrecioFijo, Recargo, Regla, VersionTarifa, Zona

# Providencia, Las Condes, Vitacura, Ñuñoa y Lo Barnechea.
ORIENTE = ["13123", "13114", "13132", "13120", "13115"]
SANTIAGO = "13101"
NOCHE = [{"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]}]


def cargar(empresa) -> bool:
    if empresa.slug != "transportes-andes" or VersionTarifa.objects.filter(empresa=empresa).exists():
        return False
    administrador = Usuario.objects.filter(empresa=empresa, rol=Rol.ADMINISTRADOR).order_by("pk").first()
    if administrador is None:
        return False
    borrador = versiones.obtener_borrador(administrador)
    Regla.objects.filter(version=borrador, es_general=True).update(
        parametros={"banderazo": 1500, "por_km": 700, "por_minuto": 150}, minimo=6000
    )
    # DC-103: el pasajero ve lo que se le cobrará (en Pacífico queda apagado: sin tarifa).
    PoliticaCobro.objects.filter(version=borrador).update(redondeo=100, mostrar_precio_pasajero=True)

    geocerca = Geocerca.objects.filter(empresa=empresa, nombre=NOMBRE_ZONA_SCL).first()
    aeropuerto = Zona.objects.create(version=borrador, nombre="Aeropuerto", tipo="AREA", geocerca=geocerca)
    oriente = None
    comunas = {c.codigo: c for c in Comuna.objects.filter(codigo__in=[*ORIENTE, SANTIAGO])}
    if comunas:
        oriente = Zona.objects.create(version=borrador, nombre="Oriente", tipo="COMUNAS")
        oriente.comunas.set([comunas[c] for c in ORIENTE if c in comunas])
        PrecioFijo.objects.create(
            version=borrador, origen_zona=aeropuerto, destino_zona=oriente, precio=22000
        )
        if SANTIAGO in comunas:
            PrecioFijo.objects.create(
                version=borrador, origen_zona=aeropuerto, destino_comuna=comunas[SANTIAGO], precio=18000
            )

    Recargo.objects.create(
        version=borrador,
        nombre="Nocturno",
        tipo="PORCENTAJE",
        valor=20,
        aplica="AUTOMATICO",
        condiciones=NOCHE,
        tope=5000,
    )
    Recargo.objects.create(
        version=borrador,
        nombre="Retiro en aeropuerto",
        tipo="FIJO",
        valor=3000,
        aplica="AUTOMATICO",
        condiciones=[{"dato": "origen_zona", "operador": "es", "valor": "Aeropuerto"}],
    )
    Recargo.objects.create(
        version=borrador,
        nombre="Maleta extra",
        tipo="POR_UNIDAD",
        unidad="MALETAS",
        cantidad_incluida=2,
        valor=1000,
        aplica="AUTOMATICO",
    )
    Recargo.objects.create(
        version=borrador, nombre="Silla de niño", tipo="FIJO", valor=2000, aplica="CONDUCTOR", orden=1
    )
    Regla.objects.create(
        version=borrador,
        orden=1,
        nombre="Fin de semana",
        nombre_publico="Tarifa de fin de semana",
        condiciones=[{"dato": "dia_semana", "operador": "en", "valor": [5, 6]}],
        formula="HEREDADA",
        parametros={"porcentaje": 10},
    )
    Regla.objects.create(
        version=borrador,
        orden=2,
        nombre="Viajes largos",
        condiciones=[{"dato": "distancia_km", "operador": "mayor", "valor": 40}],
        formula="TRAMOS",
        parametros={
            "banderazo": 1500,
            "tramos": [
                {"desde_km": 0, "hasta_km": 40, "por_km": 700},
                {"desde_km": 40, "hasta_km": None, "por_km": 550},
            ],
        },
    )
    publicacion.publicar(administrador, nota="Tarifa inicial (demo)")

    # Un borrador con un cambio, para ver el estado «sin publicar».
    nuevo = versiones.obtener_borrador(administrador)
    PrecioFijo.objects.filter(version=nuevo, destino_zona__nombre="Oriente").update(precio=23000)
    return True
