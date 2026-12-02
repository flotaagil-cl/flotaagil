"""CC-28 (DC-88): carga o actualiza el catálogo de comunas desde un GeoJSON (FeatureCollection).

La fuente se elige al cargarla, revisando su licencia y su atribución. Hoy es la capa «División comunal» de la
Biblioteca del Congreso Nacional (DC-102): uso libre citando a la BCN. Se filtra la Región Metropolitana
(`codregion` 13), se pasa a WGS 84 y se guarda como GeoJSON con `codigo` (CUT de 5 dígitos), `nombre` y
`region`. Por defecto lee esas propiedades; si el archivo usa otros nombres, se indican con opciones.
Es idempotente: una comuna que ya existe (mismo código) se actualiza.

    python manage.py cargar_comunas comunas-rm.geojson --campo-codigo CUT_COM --campo-nombre COMUNA
"""

import json

from django.contrib.gis.geos import GEOSException, GEOSGeometry, MultiPolygon
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.tarifas.models import Comuna


def _multipoligono(geometria: dict) -> MultiPolygon:
    figura = GEOSGeometry(json.dumps(geometria), srid=4326)
    if figura.geom_type == "Polygon":
        return MultiPolygon(figura, srid=4326)
    if figura.geom_type == "MultiPolygon":
        return figura
    raise ValueError(f"se esperaba un polígono y llegó {figura.geom_type}")


class Command(BaseCommand):
    help = "Carga o actualiza las comunas (código CUT, nombre, región y polígono) desde un GeoJSON."

    def add_arguments(self, parser):
        parser.add_argument("archivo")
        parser.add_argument("--campo-codigo", default="codigo")
        parser.add_argument("--campo-nombre", default="nombre")
        parser.add_argument("--campo-region", default="region")
        parser.add_argument("--region", default=None, help="Región que se asigna si el archivo no la trae")

    def handle(self, *args, archivo, campo_codigo, campo_nombre, campo_region, region, **opciones):
        try:
            with open(archivo, encoding="utf-8") as entrada:
                datos = json.load(entrada)
        except (OSError, ValueError) as error:
            raise CommandError(f"No se pudo leer {archivo}: {error}") from error
        rasgos = datos.get("features") if isinstance(datos, dict) else None
        if not isinstance(rasgos, list) or not rasgos:
            raise CommandError("El archivo no es una FeatureCollection con comunas.")
        nuevas = actualizadas = 0
        with transaction.atomic():
            for numero, rasgo in enumerate(rasgos, start=1):
                propiedades = rasgo.get("properties") or {}
                codigo = str(propiedades.get(campo_codigo) or "").strip()
                nombre = str(propiedades.get(campo_nombre) or "").strip()
                region_comuna = str(propiedades.get(campo_region) or region or "").strip()
                if not codigo or not nombre or not region_comuna:
                    raise CommandError(f"Comuna {numero}: falta el código, el nombre o la región.")
                try:
                    geometria = _multipoligono(rasgo.get("geometry"))
                except (GEOSException, ValueError, TypeError) as error:
                    raise CommandError(f"Comuna {numero} ({nombre}): geometría inválida: {error}") from error
                _, creada = Comuna.objects.update_or_create(
                    codigo=codigo.zfill(5),
                    defaults={"nombre": nombre, "region": region_comuna, "geometria": geometria},
                )
                nuevas += creada
                actualizadas += not creada
        self.stdout.write(f"Comunas: {nuevas} nuevas y {actualizadas} actualizadas.")
