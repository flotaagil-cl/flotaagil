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

from . import publicacion, servicios, versiones
from .models import (
    Comuna,
    EstadoVersion,
    PoliticaCobro,
    PrecioFijo,
    Recargo,
    Regla,
    TipoZona,
    VersionTarifa,
    Zona,
)

# Providencia, Las Condes, Vitacura, Ñuñoa, Lo Barnechea y La Reina.
ORIENTE = ["13123", "13114", "13132", "13120", "13115", "13113"]
# Santiago, San Miguel, La Florida y Maipú.
CENTRO_SUR = ["13101", "13130", "13110", "13119"]
SANTIAGO = "13101"
NOCHE = [{"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]}]


def _asegurar_zona_comunas(
    version: VersionTarifa,
    aeropuerto: Zona | None,
    nombre: str,
    codigos: list[str],
    precio_vigente: int,
    precio_borrador: int,
) -> bool:
    comunas = [Comuna.objects.filter(codigo=c).first() for c in codigos]
    comunas = [c for c in comunas if c is not None]
    if not comunas:
        return False

    hubo_cambios = False
    zona, creada = Zona.objects.get_or_create(
        version=version, nombre=nombre, defaults={"tipo": TipoZona.COMUNAS}
    )
    if creada:
        hubo_cambios = True
    actuales = set(zona.comunas.values_list("codigo", flat=True))
    esperadas = {c.codigo for c in comunas}
    if not esperadas.issubset(actuales):
        zona.comunas.add(*comunas)
        hubo_cambios = True

    if aeropuerto is not None:
        existe_precio = (
            PrecioFijo.objects.filter(version=version, categoria__isnull=True)
            .filter(origen_zona=aeropuerto, destino_zona=zona)
            .exists()
            or PrecioFijo.objects.filter(
                version=version, categoria__isnull=True, origen_zona=zona, destino_zona=aeropuerto
            ).exists()
        )
        if not existe_precio:
            PrecioFijo.objects.create(
                version=version,
                origen_zona=aeropuerto,
                destino_zona=zona,
                precio=precio_borrador if version.estado == EstadoVersion.BORRADOR else precio_vigente,
            )
            hubo_cambios = True
    return hubo_cambios


def asegurar_zonas_demo(empresa) -> bool:
    """Asegura de forma idempotente las zonas «Oriente» y «Centro / Sur» con sus precios fijos."""
    if empresa.slug != "transportes-andes":
        return False

    geocerca = Geocerca.objects.filter(empresa=empresa, nombre=NOMBRE_ZONA_SCL).first()
    versiones_activas = VersionTarifa.objects.filter(
        empresa=empresa, estado__in=[EstadoVersion.VIGENTE, EstadoVersion.BORRADOR]
    ).order_by("numero")
    hubo_cambios = False
    limpiar_cache = False

    for version in versiones_activas:
        cambios_version = False
        aeropuerto = Zona.objects.filter(version=version, nombre="Aeropuerto").first()
        if aeropuerto is None and geocerca is not None:
            aeropuerto = Zona.objects.create(
                version=version, nombre="Aeropuerto", tipo=TipoZona.AREA, geocerca=geocerca
            )
            cambios_version = True

        if _asegurar_zona_comunas(version, aeropuerto, "Oriente", ORIENTE, 22000, 23000):
            cambios_version = True
        if _asegurar_zona_comunas(version, aeropuerto, "Centro / Sur", CENTRO_SUR, 18000, 19000):
            cambios_version = True

        if cambios_version:
            hubo_cambios = True
            if version.estado == EstadoVersion.VIGENTE:
                limpiar_cache = True

    if limpiar_cache:
        servicios._cargar_publicada.cache_clear()
    return hubo_cambios


def asegurar_zona_oriente(empresa) -> bool:
    """Alias retrocompatible de asegurar_zonas_demo."""
    return asegurar_zonas_demo(empresa)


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
    comunas = {c.codigo: c for c in Comuna.objects.filter(codigo__in=[*ORIENTE, *CENTRO_SUR])}
    if comunas:
        oriente_comunas = [comunas[c] for c in ORIENTE if c in comunas]
        if oriente_comunas:
            oriente = Zona.objects.create(version=borrador, nombre="Oriente", tipo="COMUNAS")
            oriente.comunas.set(oriente_comunas)
            PrecioFijo.objects.create(
                version=borrador, origen_zona=aeropuerto, destino_zona=oriente, precio=22000
            )
        centro_sur_comunas = [comunas[c] for c in CENTRO_SUR if c in comunas]
        if centro_sur_comunas:
            centro_sur = Zona.objects.create(version=borrador, nombre="Centro / Sur", tipo="COMUNAS")
            centro_sur.comunas.set(centro_sur_comunas)
            PrecioFijo.objects.create(
                version=borrador, origen_zona=aeropuerto, destino_zona=centro_sur, precio=18000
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
        version=borrador, nombre="Silla de niño", tipo="FIJO", valor=2000, aplica="DESPACHO", orden=1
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

    # Un borrador con cambios en ambas zonas, para ver el estado «sin publicar».
    nuevo = versiones.obtener_borrador(administrador)
    PrecioFijo.objects.filter(version=nuevo, destino_zona__nombre="Oriente").update(precio=23000)
    PrecioFijo.objects.filter(version=nuevo, destino_zona__nombre="Centro / Sur").update(precio=19000)
    return True
