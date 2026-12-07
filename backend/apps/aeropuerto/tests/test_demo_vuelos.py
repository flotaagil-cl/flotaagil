"""Generación dinámica de vuelos demo y consulta en vivo desde Vuelos de hoy (HU-27, HU-69)."""

from datetime import timedelta

import pytest
from django.urls import reverse
from django.utils import timezone

from apps.aeropuerto.demo import PARRILLA_VUELOS_DEMO, asegurar_vuelos_demo_vigentes
from apps.aeropuerto.models import AlertaVuelo, EstadoVuelo, Vuelo
from apps.reservas.models import Viaje

URL_HOY = reverse("vuelos-de-hoy")
URL_CONSULTAR = reverse("vuelos-de-hoy-consultar")
pytestmark = pytest.mark.django_db


@pytest.fixture
def api(panel, despachador):
    panel.force_authenticate(despachador)
    return panel


class TestAsegurarVuelosDemo:
    def test_no_corre_si_debug_esta_apagado_o_hay_api_key(self, empresa, settings):
        settings.DEBUG = False
        settings.FLIGHTAWARE_API_KEY = ""
        assert asegurar_vuelos_demo_vigentes(empresa) == 0
        assert Vuelo.objects.count() == 0

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = "clave-real-sintetica"
        assert asegurar_vuelos_demo_vigentes(empresa) == 0
        assert Vuelo.objects.count() == 0

    def test_genera_6_vuelos_por_3_dias_y_es_idempotente(self, empresa, settings):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        creados = asegurar_vuelos_demo_vigentes(empresa)
        assert creados == len(PARRILLA_VUELOS_DEMO) * 3 + 2 == 20
        assert Viaje.objects.filter(empresa=empresa).count() == 20

        hoy = timezone.localdate()
        assert Vuelo.objects.filter(viaje__empresa=empresa, fecha=hoy).count() == 8
        for offset in (1, 2):
            dia = hoy + timedelta(days=offset)
            assert Vuelo.objects.filter(viaje__empresa=empresa, fecha=dia).count() == 6

        # Hoy incluye un aterrizado temprano, 2 reservas compartiendo LA 415 (+25 min, 1 alerta) y KMIA.
        aterrizado_hoy = Vuelo.objects.get(viaje__empresa=empresa, fecha=hoy, numero="LA 305")
        assert aterrizado_hoy.estado_vuelo == EstadoVuelo.ATERRIZADO

        compartidos = list(Vuelo.objects.filter(viaje__empresa=empresa, fecha=hoy, numero="LA 415"))
        assert len(compartidos) == 2
        for demorado in compartidos:
            assert demorado.estado_vuelo == EstadoVuelo.DEMORADO
            assert demorado.hora_estimada == demorado.hora_programada + timedelta(minutes=25)
            assert demorado.recogida_propuesta == demorado.hora_estimada + timedelta(
                minutes=empresa.configuracion.margen_nacional_min
            )
        alerta = AlertaVuelo.objects.get(viaje__empresa=empresa, atendida_en__isnull=True)
        assert "LA 415" in alerta.detalle
        assert "2 reservas" in alerta.detalle

        internacional = Vuelo.objects.get(viaje__empresa=empresa, fecha=hoy, numero="LA 800")
        assert internacional.origen_icao == "KMIA"

        # Segunda ejecución: completamente idempotente.
        assert asegurar_vuelos_demo_vigentes(empresa) == 0
        assert Vuelo.objects.filter(viaje__empresa=empresa).count() == 20


class TestRangoYConsultaEnVivo:
    def test_filtra_por_hoy_manana_y_proximos_3_dias_en_desarrollo(self, api, settings):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        hoy = timezone.localdate()

        resp_hoy = api.get(URL_HOY)
        assert resp_hoy.status_code == 200
        assert resp_hoy.json()["fecha"] == hoy.isoformat()
        assert len(resp_hoy.json()["viajes"]) == 8

        resp_manana = api.get(URL_HOY, {"rango": "manana"})
        assert resp_manana.status_code == 200
        assert resp_manana.json()["fecha"] == (hoy + timedelta(days=1)).isoformat()
        assert len(resp_manana.json()["viajes"]) == 6

        resp_3 = api.get(URL_HOY, {"rango": "proximos_3_dias"})
        assert resp_3.status_code == 200
        assert len(resp_3.json()["viajes"]) == 20

        assert api.get(URL_HOY, {"rango": "otro"}).status_code == 400

    def test_consultar_ahora_ejecuta_el_adaptador_sobre_vuelos_activos(self, api, settings):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        resp = api.post(URL_CONSULTAR, {"rango": "hoy"}, format="json")
        assert resp.status_code == 200
        datos = resp.json()
        # De los 8 viajes de hoy, LA 305 está ATERRIZADO y LA 415 se comparte entre 2 reservas
        # (6 consultas a la API, 7 reservas actualizadas y 1 sola alerta pendiente).
        assert datos == {"consultados": 6, "actualizados": 7, "sin_datos": 0}
        assert AlertaVuelo.objects.filter(atendida_en__isnull=True).count() == 1

    def test_agrupacion_por_numero_y_fecha_nunca_cruza_dias(self, api, empresa, monkeypatch, settings):
        from apps.aeropuerto import views as aeropuerto_views
        from apps.integraciones.vuelos import DatosVuelo
        from apps.reservas.models import Sentido
        from apps.reservas.tests.fabricas import ViajeFactory

        settings.DEBUG = False
        settings.FLIGHTAWARE_API_KEY = ""
        settings.VUELOS_CONSULTAS_POR_MINUTO = 30
        ahora = timezone.now().replace(hour=12, minute=0, second=0, microsecond=0)
        manana = ahora + timedelta(days=1)

        # Dos reservas el mismo día con formato distinto (LA 901 y LA901) + una reserva mañana (LA 901).
        for num, prog in (("LA 901", ahora), ("LA901", ahora), ("LA 901", manana)):
            viaje = ViajeFactory(
                empresa=empresa,
                sentido=Sentido.DESDE_AEROPUERTO,
                recogida_en=prog + timedelta(minutes=20),
            )
            Vuelo.objects.create(
                viaje=viaje,
                numero=num,
                fecha=timezone.localdate(prog),
                hora_programada=prog,
            )

        llamadas = []

        class ConsultorEspia:
            def consultar(self, numero, llegada_informada):
                llamadas.append((numero, timezone.localdate(llegada_informada)))
                return DatosVuelo(
                    numero,
                    llegada_informada,
                    llegada_informada + timedelta(minutes=20),
                    EstadoVuelo.DEMORADO,
                    "SCFA",
                )

        monkeypatch.setattr(aeropuerto_views, "obtener_consultor_vuelos", lambda: ConsultorEspia())
        resp = api.post(URL_CONSULTAR, {"rango": "proximos_3_dias"}, format="json")
        assert resp.status_code == 200
        # LA 901 de hoy se consulta 1 vez para ambas reservas; LA 901 de mañana se consulta aparte.
        la901_llamadas = [dia for num, dia in llamadas if num.replace(" ", "") == "LA901"]
        assert la901_llamadas == [timezone.localdate(ahora), timezone.localdate(manana)]
        # Hoy genera 1 alerta compartida para LA 901 y mañana genera su propia alerta separada.
        alertas_901 = AlertaVuelo.objects.filter(numero_vuelo__in=["LA 901", "LA901"])
        assert alertas_901.count() == 2
