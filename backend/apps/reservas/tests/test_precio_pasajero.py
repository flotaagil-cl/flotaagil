"""CC-28 (HU-85, DC-103, CP-82): el precio que ve el pasajero, con el interruptor de la empresa.

En cada canal (formulario público, portal con cuenta y convenio), con el interruptor apagado y encendido,
y para cada tipo de precio (fijo, por confirmar y estimado), más el correo de confirmación. Ese correo
(CC-22) es el del formulario público (también al confirmar); las cuentas y los convenios no reciben uno.
"""

from datetime import timedelta

import pytest
from django.core import mail
from django.urls import reverse
from django.utils import timezone

from apps.auditoria.models import Auditoria
from apps.convenios.tests.test_api import como
from apps.convenios.tests.test_api import con_cuenta as convenio_con_cuenta
from apps.portal.tests.test_portal import solicitud as solicitud_cuenta
from apps.portal.tests.test_reserva_publica import confirmar, token_del_correo
from apps.portal.tests.test_reserva_publica import datos as datos_publicos
from apps.reservas.models import Viaje
from apps.reservas.precio_pasajero import formula_publica, para_pasajero
from apps.reservas.tests.test_cotizacion import KM_TIEMPO, publicar
from apps.tarifas import calculo, versiones
from apps.tarifas.models import PoliticaCobro

pytestmark = pytest.mark.django_db

CANALES = ["publico", "cuenta", "convenio"]
KM = {"banderazo": 1500, "por_km": 700}


def solicitud_convenio():
    return {
        "nombre": "Pasajero Sintético",
        "telefono": "+56900008003",
        "origen_dir": "Av. Providencia 1234, Providencia",
        "destino_dir": "Plaza de Armas, Santiago",
        "recogida_en": (timezone.now() + timedelta(hours=2)).isoformat(),
        "declara_informados": True,
    }


@pytest.fixture
def pedir(cliente, empresa, con_cuenta, django_capture_on_commit_callbacks):
    """Pide un viaje por el canal dado y devuelve la respuesta (201) y el viaje creado."""

    def _pedir(canal):
        with django_capture_on_commit_callbacks(execute=True):
            if canal == "publico":
                url = reverse("portal-reserva-publica", args=[empresa.slug])
                respuesta = cliente.post(url, datos_publicos(), format="json")
            elif canal == "cuenta":
                respuesta = con_cuenta.post(
                    reverse("mi-cuenta-solicitudes"), solicitud_cuenta(), format="json"
                )
            else:
                convenio = convenio_con_cuenta(empresa)
                respuesta = como(convenio.usuario).post(
                    reverse("mi-convenio-solicitudes"), solicitud_convenio(), format="json"
                )
        assert respuesta.status_code == 201, respuesta.data
        return respuesta, Viaje.objects.order_by("-pk").first()

    return _pedir


def correos():
    return "\n".join(m.body for m in mail.outbox)


def correo_con(canal, texto):
    """El correo de confirmación trae el precio en el formulario público; los otros canales no envían uno."""
    if canal == "publico":
        assert texto in correos()
    else:
        assert mail.outbox == []


@pytest.mark.parametrize("canal", CANALES)
class TestPorCanal:
    def test_apagado_el_pasajero_nunca_ve_montos(self, pedir, administrador, canal):
        publicar(administrador)  # precio fijo de $12.000, interruptor apagado (por defecto)
        respuesta, viaje = pedir(canal)
        assert respuesta.data["precio"] is None
        assert para_pasajero(viaje) is None
        assert "$12.000" not in correos()
        assert "Precio" not in correos()

    def test_precio_fijo(self, pedir, administrador, canal):
        publicar(administrador, mostrar_precio_pasajero=True)
        respuesta, _ = pedir(canal)
        precio = respuesta.data["precio"]
        if canal == "publico":
            # Sin confirmar puede cambiar: es un estimado que queda fijo al confirmar.
            assert (precio["tipo"], precio["total"]) == ("ESTIMADO", 12000)
            assert "confirmes" in precio["nota"]
            correo_con(canal, "Precio estimado: $12.000.")
        else:
            assert (precio["tipo"], precio["total"], precio["tarifa"]) == ("TOTAL", 12000, None)
            assert precio["lineas"] == [{"concepto": "Regla general", "monto": 12000}]
            correo_con(canal, "Total a pagar: $12.000.")

    def test_por_confirmar_con_km_del_despachador(self, pedir, administrador, canal):
        publicar(administrador, formula="KM", parametros=KM, mostrar_precio_pasajero=True)
        respuesta, _ = pedir(canal)
        precio = respuesta.data["precio"]
        assert (precio["tipo"], precio["total"], precio["tarifa"]) == ("POR_CONFIRMAR", None, None)
        correo_con(canal, "Precio por confirmar.")
        assert "$1.500" not in correos()

    def test_estimado_con_km_del_gps(self, pedir, administrador, canal):
        publicar(
            administrador,
            formula="KM_TIEMPO",
            parametros=KM_TIEMPO,
            fuente_km="GPS",
            mostrar_precio_pasajero=True,
        )
        respuesta, _ = pedir(canal)
        precio = respuesta.data["precio"]
        tarifa = "$1.500 + $700 por km + $150 por minuto"
        assert (precio["tipo"], precio["total"], precio["tarifa"]) == ("ESTIMADO", None, tarifa)
        assert "al terminar" in precio["nota"]
        correo_con(canal, f"Precio estimado: {tarifa}.")


class TestDetalleYListas:
    def test_tu_viaje_y_mis_viajes_con_cuenta(self, pedir, con_cuenta, administrador):
        publicar(administrador, mostrar_precio_pasajero=True)
        _, viaje = pedir("cuenta")
        detalle = con_cuenta.get(reverse("mi-cuenta-reserva", args=[viaje.pk])).data
        assert (detalle["precio"]["tipo"], detalle["precio"]["total"]) == ("TOTAL", 12000)
        lista = con_cuenta.get(reverse("mi-cuenta-reservas")).data
        filas = lista["results"] if isinstance(lista, dict) else lista
        assert filas[0]["precio"]["total"] == 12000

    def test_viajes_del_convenio(self, empresa, administrador, django_capture_on_commit_callbacks):
        publicar(administrador, mostrar_precio_pasajero=True)
        convenio = convenio_con_cuenta(empresa)
        cliente = como(convenio.usuario)
        with django_capture_on_commit_callbacks(execute=True):
            cliente.post(reverse("mi-convenio-solicitudes"), solicitud_convenio(), format="json")
        datos = cliente.get(reverse("mi-convenio-reservas")).data
        filas = datos["results"] if isinstance(datos, dict) else datos
        assert filas[0]["precio"]["tipo"] == "TOTAL"

    def test_publico_al_confirmar_el_correo_trae_el_total(
        self, cliente, empresa, administrador, django_capture_on_commit_callbacks
    ):
        publicar(administrador, mostrar_precio_pasajero=True)
        with django_capture_on_commit_callbacks(execute=True):
            cliente.post(
                reverse("portal-reserva-publica", args=[empresa.slug]), datos_publicos(), format="json"
            )
        token = token_del_correo()
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            assert confirmar(cliente, empresa, token).status_code == 200
        assert "Total a pagar: $12.000." in correos()
        assert para_pasajero(Viaje.objects.get())["tipo"] == "TOTAL"

    def test_el_monto_aparece_cuando_el_despacho_ingresa_los_km(self, pedir, panel, administrador):
        publicar(administrador, formula="KM", parametros=KM, mostrar_precio_pasajero=True)
        _, viaje = pedir("cuenta")
        assert para_pasajero(viaje)["tipo"] == "POR_CONFIRMAR"
        panel.force_authenticate(administrador)
        assert (
            panel.patch(
                reverse("viaje-detail", args=[viaje.pk]), {"km_estimados": "10.0"}, format="json"
            ).status_code
            == 200
        )
        assert para_pasajero(viaje) == {
            "tipo": "TOTAL",
            "total": 8500,
            "tarifa": None,
            "nombre": "Regla general",
            "lineas": [{"concepto": "Regla general", "monto": 8500}],
            "nota": "",
        }


class TestInterruptor:
    def test_rige_al_publicar_y_queda_auditado(self, pedir, panel, administrador):
        publicar(administrador)
        panel.force_authenticate(administrador)
        respuesta = panel.patch(
            reverse("tarifas-politica-cobro"), {"mostrar_precio_pasajero": True}, format="json"
        )
        assert (respuesta.status_code, respuesta.data["mostrar_precio_pasajero"]) == (200, True)
        borrador = versiones.borrador(administrador.empresa_id)
        assert (
            Auditoria.objects.filter(entidad="TARIFA", entidad_id=borrador.pk)
            .exclude(accion__in=("CREAR_BORRADOR",))
            .exists()
        )
        _, viaje = pedir("cuenta")
        assert para_pasajero(viaje) is None  # aún en el borrador
        panel.post(reverse("tarifas-publicar"), {}, format="json")
        assert PoliticaCobro.objects.get(
            version=versiones.vigente(administrador.empresa_id)
        ).mostrar_precio_pasajero
        assert para_pasajero(viaje)["tipo"] == "TOTAL"


def test_formula_publica():
    def regla(formula, parametros, minimo=None):
        return calculo.Regla(id=1, nombre="R", formula=formula, parametros=parametros, minimo=minimo)

    assert formula_publica(regla("KM", KM)) == "$1.500 + $700 por km"
    assert formula_publica(regla("TIEMPO", {"banderazo": 1000, "por_minuto": 200}, 5000)) == (
        "$1.000 + $200 por minuto (mínimo $5.000)"
    )
    tramos = {"banderazo": 1500, "tramos": [{"desde_km": 0, "hasta_km": 40, "por_km": 700}, {"por_km": 550}]}
    assert (
        formula_publica(regla("TRAMOS", tramos))
        == "$1.500 + $700 por km hasta el km 40 + $550 por km desde ahí"
    )
    assert formula_publica(regla("FIJO", {"precio": 9000})) == ""
