"""CC-28 (DC-88, DC-105): carga del catálogo de comunas desde un GeoJSON (FeatureCollection).

La usan el comando `cargar_comunas` (para actualizar el catálogo) y la migración que lo carga cuando está
vacío. Recibe el modelo como parámetro porque la migración trabaja con el modelo histórico.
"""

import json
from pathlib import Path

from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiPolygon
from django.db import transaction

# DC-105: las 52 comunas de la Región Metropolitana ya procesadas (fuente BCN, ver datos/README.md).
ARCHIVO_RM = Path(__file__).resolve().parent / "datos" / "comunas-rm-bcn.geojson"


class ErrorDeCarga(ValueError):
    """El archivo no se pudo leer o una comuna viene incompleta. El mensaje dice cuál."""


def _multipoligono(geometria: dict) -> MultiPolygon:
    figura = GEOSGeometry(json.dumps(geometria), srid=4326)
    if figura.geom_type == "Polygon":
        return MultiPolygon(figura, srid=4326)
    if figura.geom_type == "MultiPolygon":
        return figura
    raise ValueError(f"se esperaba un polígono y llegó {figura.geom_type}")


def leer(archivo) -> list[dict]:
    try:
        with open(archivo, encoding="utf-8") as entrada:
            datos = json.load(entrada)
    except (OSError, ValueError) as error:
        raise ErrorDeCarga(f"No se pudo leer {archivo}: {error}") from error
    rasgos = datos.get("features") if isinstance(datos, dict) else None
    if not isinstance(rasgos, list) or not rasgos:
        raise ErrorDeCarga("El archivo no es una FeatureCollection con comunas.")
    return rasgos


def cargar(
    modelo,
    rasgos: list[dict],
    *,
    campo_codigo: str = "codigo",
    campo_nombre: str = "nombre",
    campo_region: str = "region",
    region: str | None = None,
) -> tuple[int, int]:
    """Crea o actualiza cada comuna por su código CUT (idempotente). Devuelve (nuevas, actualizadas)."""
    nuevas = actualizadas = 0
    with transaction.atomic():
        for numero, rasgo in enumerate(rasgos, start=1):
            propiedades = rasgo.get("properties") or {}
            codigo = str(propiedades.get(campo_codigo) or "").strip()
            nombre = str(propiedades.get(campo_nombre) or "").strip()
            region_comuna = str(propiedades.get(campo_region) or region or "").strip()
            if not codigo or not nombre or not region_comuna:
                raise ErrorDeCarga(f"Comuna {numero}: falta el código, el nombre o la región.")
            try:
                geometria = _multipoligono(rasgo.get("geometry"))
            except (GEOSException, ValueError, TypeError) as error:
                raise ErrorDeCarga(f"Comuna {numero} ({nombre}): geometría inválida: {error}") from error
            _, creada = modelo.objects.update_or_create(
                codigo=codigo.zfill(5),
                defaults={"nombre": nombre, "region": region_comuna, "geometria": geometria},
            )
            nuevas += creada
            actualizadas += not creada
    return nuevas, actualizadas
