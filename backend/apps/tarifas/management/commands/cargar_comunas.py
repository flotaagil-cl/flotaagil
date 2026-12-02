"""CC-28 (DC-88): carga o actualiza el catálogo de comunas desde un GeoJSON (FeatureCollection).

La fuente se elige al cargarla, revisando su licencia y su atribución. Hoy es la capa «División comunal» de la
Biblioteca del Congreso Nacional (DC-102): uso libre citando a la BCN. Se filtra la Región Metropolitana
(`codregion` 13), se pasa a WGS 84 y se guarda como GeoJSON con `codigo` (CUT de 5 dígitos), `nombre` y
`region`. Por defecto lee esas propiedades; si el archivo usa otros nombres, se indican con opciones.
Es idempotente: una comuna que ya existe (mismo código) se actualiza. Desde DC-105 el GeoJSON de la RM viene
en el repositorio (`apps/tarifas/datos/`) y una migración lo carga si el catálogo está vacío; este comando
queda para actualizarlo (sin argumentos, vuelve a cargar ese archivo).

    python manage.py cargar_comunas comunas-rm.geojson --campo-codigo CUT_COM --campo-nombre COMUNA
"""

from django.core.management.base import BaseCommand, CommandError

from apps.tarifas import comunas
from apps.tarifas.models import Comuna


class Command(BaseCommand):
    help = "Carga o actualiza las comunas (código CUT, nombre, región y polígono) desde un GeoJSON."

    def add_arguments(self, parser):
        parser.add_argument(
            "archivo",
            nargs="?",
            default=str(comunas.ARCHIVO_RM),
            help="GeoJSON de comunas. Por defecto, el de la RM que viene en el repositorio (DC-105).",
        )
        parser.add_argument("--campo-codigo", default="codigo")
        parser.add_argument("--campo-nombre", default="nombre")
        parser.add_argument("--campo-region", default="region")
        parser.add_argument("--region", default=None, help="Región que se asigna si el archivo no la trae")

    def handle(self, *args, archivo, campo_codigo, campo_nombre, campo_region, region, **opciones):
        try:
            nuevas, actualizadas = comunas.cargar(
                Comuna,
                comunas.leer(archivo),
                campo_codigo=campo_codigo,
                campo_nombre=campo_nombre,
                campo_region=campo_region,
                region=region,
            )
        except comunas.ErrorDeCarga as error:
            raise CommandError(str(error)) from error
        self.stdout.write(f"Comunas: {nuevas} nuevas y {actualizadas} actualizadas.")
