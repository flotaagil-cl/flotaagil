# ruff: noqa: F811  (fixtures importadas de test_publicacion)
"""Pulido de Tarifas (DC-106): avisos «Es intencional» por versión y la tarifa típica de aeropuerto."""

import pytest
from django.urls import reverse

from apps.auditoria.models import Auditoria
from apps.tarifas import publicacion, versiones
from apps.tarifas.models import PrecioFijo, Recargo, Regla, VersionTarifa, Zona

from .test_publicacion import admin, comunas, tarifa_lista  # noqa: F401

pytestmark = pytest.mark.django_db


def avisos(admin):
    return admin.get(reverse("tarifas-validar")).data["avisos"]


class TestAvisosIntencionales:
    def test_se_acepta_por_version_queda_en_auditoria_y_vuelve_si_cambia(
        self,
        admin,
        administrador,
        comunas,
        empresa,
    ):
        borrador = tarifa_lista(administrador, comunas, empresa)
        # Un pórtico sin valores produce un aviso con su nombre en el texto.
        from apps.tarifas.models import Portico

        portico = Portico.objects.create(
            version=borrador, nombre="Lo Prado", valor_normal=0, valor_punta=0, valor_saturacion=0
        )
        aviso = next(a for a in avisos(admin) if "Lo Prado" in a["donde"])
        assert aviso["aceptado"] is False and len(aviso["clave"]) == 16

        respuesta = admin.post(reverse("tarifas-aceptar-aviso"), {"clave": aviso["clave"]}, format="json")
        assert respuesta.status_code == 200
        assert next(a for a in respuesta.data["avisos"] if a["clave"] == aviso["clave"])["aceptado"] is True
        registro = Auditoria.objects.get(accion="ACEPTAR_AVISO")
        assert registro.datos_previos["donde"] == "Pórtico «Lo Prado»"

        # Cambia lo que lo produce (el nombre del pórtico): es otro aviso y vuelve a mostrarse.
        Portico.objects.filter(pk=portico.pk).update(nombre="Lo Prado Oriente")
        nuevo = next(a for a in avisos(admin) if "Lo Prado Oriente" in a["donde"])
        assert nuevo["aceptado"] is False

    def test_sigue_aceptado_en_el_borrador_siguiente(self, admin, administrador, comunas, empresa):
        borrador = tarifa_lista(administrador, comunas, empresa)
        from apps.tarifas.models import Portico

        Portico.objects.create(
            version=borrador, nombre="Lo Prado", valor_normal=0, valor_punta=0, valor_saturacion=0
        )
        clave = next(a for a in avisos(admin) if "Lo Prado" in a["donde"])["clave"]
        admin.post(reverse("tarifas-aceptar-aviso"), {"clave": clave}, format="json")
        publicacion.publicar(administrador)
        nuevo = versiones.obtener_borrador(administrador)
        assert clave in nuevo.avisos_aceptados

    def test_una_clave_que_no_esta_se_rechaza(self, admin, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        respuesta = admin.post(reverse("tarifas-aceptar-aviso"), {"clave": "no-existe"}, format="json")
        assert respuesta.status_code == 400
        assert not Auditoria.objects.filter(accion="ACEPTAR_AVISO").exists()

    def test_sin_borrador_404(self, admin):
        assert admin.post(reverse("tarifas-aceptar-aviso"), {"clave": "x"}, format="json").status_code == 404


class TestPlantillaAeropuerto:
    def test_llena_el_borrador_sin_publicar(self, admin, comunas):
        respuesta = admin.post(reverse("tarifas-plantilla"))
        assert respuesta.status_code == 200
        borrador = VersionTarifa.objects.get(estado="BORRADOR")
        general = Regla.objects.get(version=borrador, es_general=True)
        assert (general.formula, general.minimo) == ("KM_TIEMPO", 7000)
        assert set(Zona.objects.filter(version=borrador).values_list("nombre", flat=True)) == {
            "Aeropuerto",
            "Oriente",
        }
        assert PrecioFijo.objects.filter(version=borrador, precio=25000).exists()
        assert Recargo.objects.get(version=borrador, nombre="Silla de niño").aplica == "DESPACHO"
        assert Recargo.objects.get(version=borrador, nombre="Mascota").aplica == "CONDUCTOR"
        assert not VersionTarifa.objects.filter(estado="VIGENTE").exists()
        assert Auditoria.objects.filter(accion="PLANTILLA_AEROPUERTO").exists()

    def test_no_pisa_un_borrador_con_contenido_ni_una_tarifa_publicada(
        self,
        admin,
        administrador,
        comunas,
        empresa,
    ):
        tarifa_lista(administrador, comunas, empresa)
        assert admin.post(reverse("tarifas-plantilla")).status_code == 400
        publicacion.publicar(administrador)
        assert admin.post(reverse("tarifas-plantilla")).status_code == 400


class TestEjemploDeRegla:
    def test_calcula_con_el_motor_minimo_descuento_y_redondeo(self, admin):
        cuerpo = {
            "formula": "KM_TIEMPO",
            "parametros": {"banderazo": 2000, "por_km": 800, "por_minuto": 150},
            "minimo": 7000,
            "redondeo": 1000,
            "descuento_tipo": "PORCENTAJE",
            "descuento_valor": 10,
        }
        datos = admin.post(reverse("tarifas-regla-ejemplo"), cuerpo, format="json").data
        # 2.000 + 15 km por 800 + 25 min por 150 = 17.750; menos 10 % = 15.975; redondeado a 16.000.
        assert (datos["total"], datos["minutos"]) == (16000, 25)

    def test_parametros_incompletos_no_tienen_ejemplo(self, admin):
        cuerpo = {"formula": "KM", "parametros": {"banderazo": 2000}}
        assert admin.post(reverse("tarifas-regla-ejemplo"), cuerpo, format="json").data["total"] is None

    def test_la_que_corresponda_no_tiene_ejemplo_aislado(self, admin):
        cuerpo = {"formula": "HEREDADA", "parametros": {"porcentaje": 10}}
        assert admin.post(reverse("tarifas-regla-ejemplo"), cuerpo, format="json").status_code == 400


class TestFormaDeZona:
    def test_area_y_comunas(self, admin, administrador, comunas, empresa):
        borrador = tarifa_lista(administrador, comunas, empresa)
        area = Zona.objects.get(version=borrador, nombre="Aeropuerto")
        forma = admin.get(reverse("tarifa-zona-forma", args=[area.pk])).data["geometria"]
        assert forma["type"] == "Polygon"
        por_comunas = Zona.objects.create(version=borrador, nombre="Centro", tipo="COMUNAS")
        por_comunas.comunas.set([comunas["13101"], comunas["13123"]])
        forma = admin.get(reverse("tarifa-zona-forma", args=[por_comunas.pk])).data["geometria"]
        assert forma["type"] in {"Polygon", "MultiPolygon"}
        vacia = Zona.objects.create(version=borrador, nombre="Vacía", tipo="COMUNAS")
        assert admin.get(reverse("tarifa-zona-forma", args=[vacia.pk])).data["geometria"] is None
