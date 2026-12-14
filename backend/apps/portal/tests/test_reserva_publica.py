"""HU-51 (CC-22): reserva pública confirmada por correo. CP-47 (formulario) y CP-48 (confirmación)."""

import re
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from django.conf import settings
from django.core import mail
from django.urls import reverse
from django.utils import timezone

from apps.aeropuerto.models import EstadoVuelo, Vuelo
from apps.cuentas.tests.fabricas import EmpresaFactory
from apps.reservas import expiracion
from apps.reservas import servicios as reservas
from apps.reservas.models import EstadoViaje, HistorialEstado, Pasajero, Viaje

E = EstadoViaje


@pytest.fixture
def base(db):
    return EmpresaFactory(modulo_cuentas=False)


def datos(**cambios):
    d = {
        "nombre": "Paula Pasajera",
        "telefono": "+56900009401",
        "correo": "paula@correo.example",
        "origen_dir": "Av. Providencia 1208, Providencia",
        "destino_dir": "Plaza de Armas, Santiago",
        "recogida_en": (timezone.now() + timedelta(days=3)).isoformat(),
        "sentido": "URBANO",
        "acepta_privacidad": True,
    }
    d.update(cambios)
    return d


def reservar(cliente, empresa, capturar, **cambios):
    with capturar(execute=True):
        return cliente.post(
            reverse("portal-reserva-publica", args=[empresa.slug]), datos(**cambios), format="json"
        )


def token_del_correo() -> str:
    return re.search(r"/confirmar/(\S+)", mail.outbox[-1].body).group(1)


def confirmar(cliente, empresa, token):
    return cliente.post(
        reverse("portal-reserva-confirmar", args=[empresa.slug]), {"token": token}, format="json"
    )


@pytest.mark.django_db
class TestReservaPublica:
    def test_crea_pendiente_y_envia_el_enlace(self, cliente, base, django_capture_on_commit_callbacks):
        respuesta = reservar(cliente, base, django_capture_on_commit_callbacks)
        assert respuesta.status_code == 201, respuesta.data
        viaje = Viaje.objects.get()
        assert (viaje.estado, viaje.contacto_correo, viaje.privacidad_version) == (
            E.PENDIENTE_CONFIRMACION,
            "paula@correo.example",
            settings.AVISO_PRIVACIDAD_VERSION,
        )
        assert viaje.confirmar_hasta == viaje.recogida_en - timedelta(hours=24)
        assert Pasajero.objects.get().privacidad_aceptada_en is not None
        assert mail.outbox[-1].to == ["paula@correo.example"]
        assert "convenio" not in mail.outbox[-1].body.lower()

    def test_con_menos_de_un_dia_el_plazo_es_de_60_min(
        self, cliente, base, django_capture_on_commit_callbacks
    ):
        antes = timezone.now()
        recogida = (antes + timedelta(hours=5)).isoformat()
        reservar(cliente, base, django_capture_on_commit_callbacks, recogida_en=recogida)
        plazo = Viaje.objects.get().confirmar_hasta - antes
        assert timedelta(minutes=59) < plazo < timedelta(minutes=61)

    def test_empresa_sin_convenio_guarda_sus_datos_e_invita(
        self, cliente, base, django_capture_on_commit_callbacks
    ):
        empresa = {"es_empresa": True, "empresa_razon_social": "Minera Sintética S.A."}
        empresa |= {"empresa_rut": "76.543.210-3", "empresa_contacto": "Ana Contacto"}
        assert reservar(cliente, base, django_capture_on_commit_callbacks, **empresa).status_code == 201
        viaje = Viaje.objects.get()
        assert (viaje.empresa_cliente_rut, viaje.convenio) == ("76543210-3", None)
        assert f"/solicitar/{base.slug}/convenio" in mail.outbox[-1].body

    @pytest.mark.parametrize(
        ("cambios", "campo"),
        [
            ({"acepta_privacidad": False}, "acepta_privacidad"),
            ({"correo": "no-es-correo"}, "correo"),
            (
                {
                    "es_empresa": True,
                    "empresa_razon_social": "X",
                    "empresa_rut": "1-1",
                    "empresa_contacto": "Y",
                },
                "empresa_rut",
            ),
            ({"es_empresa": True}, "empresa_razon_social"),
        ],
    )
    def test_validaciones(self, cliente, base, django_capture_on_commit_callbacks, cambios, campo):
        respuesta = reservar(cliente, base, django_capture_on_commit_callbacks, **cambios)
        assert respuesta.status_code == 400
        assert campo in respuesta.data
        assert not Viaje.objects.exists()

    def test_campo_trampa_no_crea_nada(self, cliente, base, django_capture_on_commit_callbacks):
        respuesta = reservar(
            cliente, base, django_capture_on_commit_callbacks, sitio_web="http://spam.example"
        )
        assert respuesta.status_code == 201
        assert not Viaje.objects.exists() and not mail.outbox

    def test_limite_por_correo(self, cliente, base, django_capture_on_commit_callbacks):
        # DC-59 (HU-60): parámetro de la empresa (5 por hora por defecto).
        base.configuracion.reserva_publica_max_correo_hora = 2
        base.configuracion.save()
        for i in range(2):
            assert (
                reservar(
                    cliente, base, django_capture_on_commit_callbacks, telefono=f"+5690000940{i}"
                ).status_code
                == 201
            )
        respuesta = reservar(cliente, base, django_capture_on_commit_callbacks, telefono="+56900009409")
        assert respuesta.status_code == 429
        assert respuesta.data["code"] == "limite_correo"

    def test_limite_por_ip(self, cliente, base, django_capture_on_commit_callbacks):
        base.configuracion.reserva_publica_max_ip_hora = 2
        base.configuracion.save()
        for i in range(2):
            correo = f"p{i}@correo.example"
            assert (
                reservar(cliente, base, django_capture_on_commit_callbacks, correo=correo).status_code == 201
            )
        respuesta = reservar(cliente, base, django_capture_on_commit_callbacks, correo="p9@correo.example")
        assert (respuesta.status_code, respuesta.data["code"]) == (429, "limite_ip")

    def test_valores_por_defecto(self, base):
        config = base.configuracion
        assert (
            config.reserva_publica_max_ip_hora,
            config.reserva_publica_max_correo_hora,
            config.reserva_publica_max_convenio_hora,
            config.cierre_no_confirmada_horas,
        ) == (20, 5, 30, 2)

    def test_con_el_modulo_tambien_se_reserva_sin_cuenta(self, cliente, django_capture_on_commit_callbacks):
        # HU-60: «Reservar sin cuenta» también en las empresas con el módulo; los avisos van por correo.
        con_modulo = EmpresaFactory(modulo_cuentas=True)
        assert reservar(cliente, con_modulo, django_capture_on_commit_callbacks).status_code == 201
        assert f"/solicitar/{con_modulo.slug}/confirmar/" in mail.outbox[-1].body


@pytest.mark.django_db
class TestConfirmar:
    def test_confirma_una_sola_vez(self, cliente, base, django_capture_on_commit_callbacks):
        reservar(cliente, base, django_capture_on_commit_callbacks)
        token = token_del_correo()
        respuesta = confirmar(cliente, base, token)
        assert respuesta.status_code == 200, respuesta.data
        viaje = Viaje.objects.get()
        assert viaje.estado == E.SOLICITADO
        assert HistorialEstado.objects.filter(
            viaje=viaje, estado_nuevo=E.SOLICITADO, actor="PASAJERO"
        ).exists()
        assert confirmar(cliente, base, token).status_code == 409

    def test_vencido(self, cliente, base, django_capture_on_commit_callbacks):
        reservar(cliente, base, django_capture_on_commit_callbacks)
        Viaje.objects.update(confirmar_hasta=timezone.now() - timedelta(minutes=1))
        assert confirmar(cliente, base, token_del_correo()).status_code == 410
        assert Viaje.objects.get().estado == E.PENDIENTE_CONFIRMACION

    def test_enlace_alterado_o_de_otra_empresa(self, cliente, base, django_capture_on_commit_callbacks):
        reservar(cliente, base, django_capture_on_commit_callbacks)
        token = token_del_correo()
        assert confirmar(cliente, base, token[:-2] + "xx").status_code == 400
        otra = EmpresaFactory(modulo_cuentas=False)
        assert confirmar(cliente, otra, token).status_code == 400

    def test_la_expiracion_de_15_min_no_la_cancela(self, cliente, base, django_capture_on_commit_callbacks):
        reservar(cliente, base, django_capture_on_commit_callbacks)
        expiracion.expirar_pendientes(ahora=timezone.now() + timedelta(hours=2))
        assert Viaje.objects.get().estado == E.PENDIENTE_CONFIRMACION


SANTIAGO = ZoneInfo("America/Santiago")


@pytest.mark.django_db
class TestVueloDesarrolloReservaPublica:
    def _reservar_vuelo(self, cliente, base, capturar, numero: str, fecha: str):
        return reservar(
            cliente,
            base,
            capturar,
            recogida_en=None,
            sentido="DESDE_AEROPUERTO",
            origen_dir="Aeropuerto Arturo Merino Benítez, Pudahuel",
            vuelo={"numero": numero, "fecha": fecha},
        )

    def test_parrilla_futura_hoy_y_ficticio_calculan_recogida_valida(
        self, cliente, base, settings, django_capture_on_commit_callbacks
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        hoy = timezone.localdate().isoformat()
        minimo = timezone.now() + timedelta(minutes=base.configuracion.anticipacion_minima_min)
        esperados = (
            ("LA 800", base.configuracion.margen_internacional_min),
            ("LA 912", base.configuracion.margen_nacional_min),
        )

        for idx, (numero, margen_min) in enumerate(esperados):
            respuesta = self._reservar_vuelo(cliente, base, django_capture_on_commit_callbacks, numero, hoy)
            assert respuesta.status_code == 201, respuesta.data
            viaje = Viaje.objects.order_by("pk")[idx]
            assert viaje.sentido == "DESDE_AEROPUERTO"
            assert viaje.recogida_en == viaje.vuelo.hora_programada + timedelta(minutes=margen_min)
            assert viaje.recogida_en >= minimo

    def test_la800_en_parrilla_futura_toma_hora_demo_y_origen(
        self, cliente, base, settings, monkeypatch, django_capture_on_commit_callbacks
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        ahora = datetime(2026, 12, 14, 10, 0, tzinfo=SANTIAGO)
        monkeypatch.setattr(timezone, "now", lambda: ahora)

        respuesta = self._reservar_vuelo(
            cliente, base, django_capture_on_commit_callbacks, "la 800", "2026-12-14"
        )
        assert respuesta.status_code == 201, respuesta.data
        viaje = Viaje.objects.get()
        llegada_esperada = datetime(2026, 12, 14, 19, 20, tzinfo=SANTIAGO)
        assert viaje.vuelo.hora_programada == llegada_esperada
        assert viaje.vuelo.origen_icao == "KMIA"
        assert viaje.recogida_en == llegada_esperada + timedelta(
            minutes=base.configuracion.margen_internacional_min
        )

    def test_la415_en_vuelo_compartido_conserva_hora_demo_y_demora(
        self, cliente, base, settings, monkeypatch, django_capture_on_commit_callbacks
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        ahora = datetime(2026, 12, 14, 10, 0, tzinfo=SANTIAGO)
        monkeypatch.setattr(timezone, "now", lambda: ahora)

        respuesta = self._reservar_vuelo(
            cliente, base, django_capture_on_commit_callbacks, "LA 415", "2026-12-14"
        )
        assert respuesta.status_code == 201, respuesta.data
        vuelo = Vuelo.objects.get()
        llegada_esperada = datetime(2026, 12, 14, 16, 40, tzinfo=SANTIAGO)
        assert vuelo.hora_programada == llegada_esperada
        assert vuelo.origen_icao == "SCFA"
        assert vuelo.estado_vuelo == EstadoVuelo.DEMORADO
        assert vuelo.hora_estimada == llegada_esperada + timedelta(minutes=25)
        assert vuelo.viaje.recogida_en == llegada_esperada + timedelta(
            minutes=base.configuracion.margen_nacional_min
        )

    @pytest.mark.parametrize(
        ("numero", "ahora_local", "llegada_esperada", "campo_margen"),
        [
            (
                "LA 912",
                datetime(2026, 12, 14, 14, 12, 25),
                datetime(2026, 12, 14, 15, 45, 0),
                "margen_nacional_min",
            ),
            (
                "LA 800",
                datetime(2026, 12, 14, 19, 30, 0),
                datetime(2026, 12, 14, 21, 0, 0),
                "margen_internacional_min",
            ),
            (
                "LA 305",
                datetime(2026, 12, 14, 10, 0, 0),
                datetime(2026, 12, 14, 11, 30, 0),
                "margen_nacional_min",
            ),
        ],
    )
    def test_ajuste_a_ahora_mas_90_redondeado_hacia_arriba(
        self,
        cliente,
        base,
        settings,
        monkeypatch,
        django_capture_on_commit_callbacks,
        numero,
        ahora_local,
        llegada_esperada,
        campo_margen,
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        ahora = ahora_local.replace(tzinfo=SANTIAGO)
        esperada = llegada_esperada.replace(tzinfo=SANTIAGO)
        monkeypatch.setattr(timezone, "now", lambda: ahora)

        respuesta = self._reservar_vuelo(
            cliente, base, django_capture_on_commit_callbacks, numero, "2026-12-14"
        )
        assert respuesta.status_code == 201, respuesta.data
        viaje = Viaje.objects.get()
        assert viaje.vuelo.hora_programada == esperada
        assert (viaje.vuelo.hora_programada.second, viaje.vuelo.hora_programada.microsecond) == (0, 0)
        margen = getattr(base.configuracion, campo_margen)
        assert viaje.recogida_en == esperada + timedelta(minutes=margen)

    def test_margen_internacional_configurable_y_hora_llegada_explicita(
        self, cliente, base, settings, django_capture_on_commit_callbacks
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        base.configuracion.margen_internacional_min = 50
        base.configuracion.margen_nacional_min = 15
        base.configuracion.save()
        llegada = (timezone.now() + timedelta(hours=3)).replace(microsecond=0)

        r_intl = reservar(
            cliente,
            base,
            django_capture_on_commit_callbacks,
            recogida_en=None,
            sentido="DESDE_AEROPUERTO",
            origen_dir="Aeropuerto Arturo Merino Benítez, Pudahuel",
            vuelo={"numero": "LA 800", "hora_llegada": llegada.isoformat()},
        )
        assert r_intl.status_code == 201, r_intl.data

        r_nac = reservar(
            cliente,
            base,
            django_capture_on_commit_callbacks,
            correo="paula2@correo.example",
            recogida_en=None,
            sentido="DESDE_AEROPUERTO",
            origen_dir="Aeropuerto Arturo Merino Benítez, Pudahuel",
            vuelo={"numero": "LA 310", "hora_llegada": llegada.isoformat()},
        )
        assert r_nac.status_code == 201, r_nac.data

        r_sin_origen = reservar(
            cliente,
            base,
            django_capture_on_commit_callbacks,
            correo="paula3@correo.example",
            recogida_en=None,
            sentido="DESDE_AEROPUERTO",
            origen_dir="Aeropuerto Arturo Merino Benítez, Pudahuel",
            vuelo={"numero": "LA 912", "hora_llegada": llegada.isoformat()},
        )
        assert r_sin_origen.status_code == 201, r_sin_origen.data

        viajes = list(Viaje.objects.order_by("pk"))
        assert viajes[0].recogida_en == llegada + timedelta(minutes=50)
        assert viajes[1].recogida_en == llegada + timedelta(minutes=15)
        assert viajes[2].recogida_en == llegada + timedelta(minutes=15)

    def test_prefijo_la4_fuera_de_parrilla_conserva_demora_y_respeta_margen_configurado(
        self, cliente, base, settings, monkeypatch, django_capture_on_commit_callbacks
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        base.configuracion.margen_nacional_min = 40
        base.configuracion.anticipacion_minima_min = 30
        base.configuracion.save()
        # 12:00 + 40 min = 12:40 < 12:00 + (30 + 15) = 12:45 -> mueve a 12:00 + 90 = 13:30.
        ahora = datetime(2026, 12, 14, 12, 0, tzinfo=SANTIAGO)
        monkeypatch.setattr(timezone, "now", lambda: ahora)

        respuesta = self._reservar_vuelo(
            cliente, base, django_capture_on_commit_callbacks, "LA 450", "2026-12-14"
        )
        assert respuesta.status_code == 201, respuesta.data
        vuelo = Vuelo.objects.get()
        esperada = datetime(2026, 12, 14, 13, 30, tzinfo=SANTIAGO)
        assert vuelo.hora_programada == esperada
        assert vuelo.estado_vuelo == EstadoVuelo.DEMORADO
        assert vuelo.hora_estimada == esperada + timedelta(minutes=25)
        assert vuelo.viaje.recogida_en == esperada + timedelta(minutes=40)

    def test_zz_rechaza_y_xx_pide_hora_manual(
        self, cliente, base, settings, django_capture_on_commit_callbacks
    ):
        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        hoy = timezone.localdate().isoformat()

        r_zz = self._reservar_vuelo(cliente, base, django_capture_on_commit_callbacks, "ZZ 999", hoy)
        assert r_zz.status_code == 400
        assert "numero" in r_zz.data["vuelo"]

        r_xx = self._reservar_vuelo(cliente, base, django_capture_on_commit_callbacks, "XX 999", hoy)
        assert r_xx.status_code == 400
        assert "hora_llegada" in r_xx.data["vuelo"]
        assert "Indica la hora de llegada" in str(r_xx.data["vuelo"]["hora_llegada"][0])
        assert not Viaje.objects.exists()

    def test_sin_debug_o_con_api_key_conserva_mediodia(
        self, cliente, base, settings, monkeypatch, django_capture_on_commit_callbacks
    ):
        manana = timezone.localdate() + timedelta(days=1)
        consultas = []
        original = reservas.verificar_vuelo

        def espiar(vuelo, consultor=None):
            consultas.append(vuelo["hora_programada"])
            return original(vuelo, consultor=consultor)

        monkeypatch.setattr(reservas, "verificar_vuelo", espiar)

        settings.DEBUG = False
        settings.FLIGHTAWARE_API_KEY = ""
        r1 = self._reservar_vuelo(
            cliente, base, django_capture_on_commit_callbacks, "LA 800", manana.isoformat()
        )
        assert r1.status_code == 201

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = "clave-sintetica"
        monkeypatch.setattr(
            reservas,
            "verificar_vuelo",
            lambda vuelo, consultor=None: (
                consultas.append(vuelo["hora_programada"])
                or {
                    "numero": vuelo["numero"],
                    "hora_programada": vuelo["hora_programada"],
                    "ultima_consulta_en": timezone.now(),
                    "verificado": True,
                }
            ),
        )
        r2 = self._reservar_vuelo(
            cliente, base, django_capture_on_commit_callbacks, "LA 800", manana.isoformat()
        )
        assert r2.status_code == 201

        mediodia = timezone.make_aware(datetime.combine(manana, time(12)))
        assert consultas == [mediodia, mediodia]
