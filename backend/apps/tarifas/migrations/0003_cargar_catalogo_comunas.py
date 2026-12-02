"""DC-105: carga el catálogo de comunas de la RM (apps/tarifas/datos/comunas-rm-bcn.geojson) si está vacío.

Así dev, CI y producción lo tienen sin pasos manuales. No toca un catálogo que ya tiene comunas: para
actualizarlo está `manage.py cargar_comunas`. Se omite con CARGAR_COMUNAS_AL_MIGRAR = False (la base de
pruebas, cuyos fixtures crean comunas sintéticas).
"""

from django.conf import settings
from django.db import migrations


def cargar_catalogo(apps, schema_editor):
    if not getattr(settings, "CARGAR_COMUNAS_AL_MIGRAR", True):
        return
    Comuna = apps.get_model("tarifas", "Comuna")
    if Comuna.objects.exists():
        return
    from apps.tarifas import comunas

    comunas.cargar(Comuna, comunas.leer(comunas.ARCHIVO_RM))


class Migration(migrations.Migration):
    dependencies = [
        ("tarifas", "0002_cc28_precio_al_pasajero"),
    ]

    # Al revertir no se borra el catálogo: las zonas y los precios fijos lo referencian.
    operations = [migrations.RunPython(cargar_catalogo, migrations.RunPython.noop)]
