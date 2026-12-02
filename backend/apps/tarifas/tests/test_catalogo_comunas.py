"""DC-105: el catálogo de comunas viene en el repositorio y lo carga la migración si está vacío."""

import importlib
import io

import pytest
from django.apps import apps as registro
from django.contrib.gis.geos import Point
from django.core.management import call_command

from apps.tarifas import comunas
from apps.tarifas.demo import ORIENTE
from apps.tarifas.models import Comuna, Zona

pytestmark = pytest.mark.django_db
migracion = importlib.import_module("apps.tarifas.migrations.0003_cargar_catalogo_comunas")


def test_el_archivo_trae_las_52_comunas_de_la_rm():
    rasgos = comunas.leer(comunas.ARCHIVO_RM)
    codigos = [r["properties"]["codigo"] for r in rasgos]
    assert len(codigos) == len(set(codigos)) == 52
    assert all(c.startswith("13") and len(c) == 5 for c in codigos)
    assert {r["properties"]["region"] for r in rasgos} == {"Metropolitana"}


def test_base_vacia_migrate_carga_las_comunas_y_la_demo_crea_oriente(settings):
    settings.CARGAR_COMUNAS_AL_MIGRAR = True
    assert not Comuna.objects.exists()
    call_command("migrate", "tarifas", "0002", verbosity=0)
    call_command("migrate", "tarifas", verbosity=0)
    assert Comuna.objects.count() == 52
    santiago = Comuna.objects.get(codigo="13101")
    assert santiago.nombre == "Santiago"
    assert santiago.geometria.contains(Point(-70.6506, -33.4378, srid=4326))  # Plaza de Armas

    settings.DEBUG = True
    call_command("datos_demo", password="clave-demo-123", stdout=io.StringIO())
    zonas = Zona.objects.filter(version__empresa__slug="transportes-andes", nombre="Oriente")
    assert zonas.exists()
    assert all(set(z.comunas.values_list("codigo", flat=True)) == set(ORIENTE) for z in zonas)


def test_no_toca_un_catalogo_con_comunas(settings):
    settings.CARGAR_COMUNAS_AL_MIGRAR = True
    Comuna.objects.create(codigo="13101", nombre="Santiago (propia)", region="Metropolitana")
    migracion.cargar_catalogo(registro, None)
    assert list(Comuna.objects.values_list("nombre", flat=True)) == ["Santiago (propia)"]


def test_se_omite_si_esta_desactivada(settings):
    settings.CARGAR_COMUNAS_AL_MIGRAR = False
    migracion.cargar_catalogo(registro, None)
    assert not Comuna.objects.exists()


def test_cargar_comunas_sin_archivo_actualiza_desde_el_del_repositorio():
    Comuna.objects.create(codigo="13101", nombre="Santiago (vieja)", region="RM")
    salida = io.StringIO()
    call_command("cargar_comunas", stdout=salida)
    assert "51 nuevas y 1 actualizadas" in salida.getvalue()
    assert Comuna.objects.get(codigo="13101").nombre == "Santiago"
