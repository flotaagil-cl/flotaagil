"""CC-28 (HU-81, CP-77): tarifas: borrador, versiones, contenido, permisos, auditoría y Excel."""

import io
import json

import pytest
from django.contrib.gis.geos import Polygon
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import CommandError, call_command
from django.urls import reverse
from openpyxl import Workbook, load_workbook

from apps.aeropuerto.models import Geocerca
from apps.auditoria.models import Auditoria
from apps.cuentas.models import Modulo
from apps.cuentas.tests.fabricas import UsuarioFactory
from apps.flota.models import CategoriaVehiculo, Vehiculo
from apps.reservas.tests.fabricas import ConvenioFactory, VehiculoFactory
from apps.tarifas import versiones
from apps.tarifas.condiciones import Contexto, errores_condiciones, errores_formula
from apps.tarifas.models import (
    Comuna,
    EstadoVersion,
    FeriadoEmpresa,
    PoliticaCobro,
    Portico,
    PrecioFijo,
    Regla,
    TramoPeaje,
    VersionTarifa,
    Zona,
)

pytestmark = pytest.mark.django_db

KM_TIEMPO = {"banderazo": 1500, "por_km": 700, "por_minuto": 150}


def url(nombre, *args):
    return reverse(nombre, args=args)


@pytest.fixture
def comunas(db):
    datos = [("13101", "Santiago"), ("13123", "Providencia"), ("13114", "Las Condes"), ("13120", "Ñuñoa")]
    return {c: Comuna.objects.create(codigo=c, nombre=n, region="Metropolitana") for c, n in datos}


@pytest.fixture
def admin(panel, administrador):
    panel.force_authenticate(administrador)
    return panel


def con_modulo(empresa, *modulos):
    return UsuarioFactory(empresa=empresa, rol="DESPACHADOR", modulos=list(modulos))


def acciones(version) -> list[str]:
    return list(
        Auditoria.objects.filter(entidad="TARIFA", entidad_id=version.pk)
        .order_by("pk")
        .values_list("accion", flat=True)
    )


def zona(admin, nombre="Oriente", comunas=("13114",)):
    respuesta = admin.post(
        url("tarifa-zona-list"),
        {"nombre": nombre, "tipo": "COMUNAS", "comunas": list(comunas)},
        format="json",
    )
    assert respuesta.status_code == 201, respuesta.data
    return respuesta.data


# --- Permisos -----------------------------------------------------------------------------------


class TestPermisos:
    def test_administrador_y_despachador_con_el_modulo(self, panel, empresa, administrador):
        for usuario in (administrador, con_modulo(empresa, Modulo.TARIFAS)):
            panel.force_authenticate(usuario)
            assert panel.get(url("tarifas")).status_code == 200

    @pytest.mark.parametrize("rol", ["DESPACHADOR", "CONDUCTOR", "PASAJERO", "CONVENIO"])
    def test_sin_el_modulo_no_entra(self, panel, empresa, rol):
        panel.force_authenticate(UsuarioFactory(empresa=empresa, rol=rol))
        for respuesta in (
            panel.get(url("tarifas")),
            panel.post(url("tarifas-borrador")),
            panel.get(url("tarifa-precio-list")),
            panel.get(url("tarifas-politica-cobro")),
            panel.get(url("tarifa-feriado-list")),
        ):
            assert respuesta.status_code == 403

    def test_tarifas_no_viene_activo_por_defecto(self, empresa):
        assert Modulo.TARIFAS not in UsuarioFactory(empresa=empresa, rol="DESPACHADOR").modulos

    def test_otra_empresa_no_ve_ni_toca_el_borrador_ajeno(self, admin, panel, otra_empresa, comunas):
        creada = zona(admin)
        ajeno = UsuarioFactory(empresa=otra_empresa, rol="ADMINISTRADOR")
        panel.force_authenticate(ajeno)
        assert panel.get(url("tarifa-zona-list")).data == []
        assert (
            panel.patch(url("tarifa-zona-detail", creada["id"]), {"nombre": "X"}, format="json").status_code
            == 404
        )
        assert panel.delete(url("tarifa-zona-detail", creada["id"])).status_code == 404


# --- Borrador y versiones -------------------------------------------------------------------------


class TestBorrador:
    def test_sin_tarifa_la_primera_edicion_crea_el_borrador_con_regla_general(
        self, admin, administrador, empresa
    ):
        assert admin.get(url("tarifas")).data == {
            "vigente": None,
            "programada": None,
            "borrador": None,
            "puede_publicar": True,
        }
        assert admin.get(url("tarifa-regla-list")).data == []
        datos = admin.post(url("tarifas-borrador")).data
        assert datos["borrador"]["numero"] == 1 and datos["borrador"]["cambios"] == 0
        borrador = VersionTarifa.objects.get(empresa=empresa)
        assert borrador.estado == EstadoVersion.BORRADOR and borrador.creada_por == administrador
        (general,) = Regla.objects.filter(version=borrador)
        assert general.es_general and general.formula == "KM_TIEMPO"
        assert PoliticaCobro.objects.get(version=borrador).tope_ajuste == 5000
        assert acciones(borrador) == ["CREAR_BORRADOR"]
        # Pedirlo otra vez devuelve el mismo.
        assert admin.post(url("tarifas-borrador")).data["borrador"]["id"] == borrador.pk

    def test_crear_contenido_sin_borrador_lo_crea(self, admin, empresa, comunas):
        zona(admin)
        borrador = versiones.borrador(empresa.pk)
        assert acciones(borrador) == ["CREAR_BORRADOR", "CREAR_ZONA"]
        assert admin.get(url("tarifas")).data["borrador"]["cambios"] == 1

    def test_editar_y_descartar_el_borrador(self, admin, empresa):
        datos = admin.patch(
            url("tarifas-borrador"), {"usar_precios_fijos": False, "nota": "Temporada alta"}, format="json"
        ).data
        assert datos["borrador"]["usar_precios_fijos"] is False
        borrador = versiones.borrador(empresa.pk)
        assert admin.delete(url("tarifas-borrador")).status_code == 204
        assert not VersionTarifa.objects.filter(pk=borrador.pk).exists()
        assert Auditoria.objects.filter(
            entidad="TARIFA", entidad_id=borrador.pk, accion="DESCARTAR_BORRADOR"
        ).exists()
        assert admin.delete(url("tarifas-borrador")).status_code == 404

    def test_el_borrador_copia_la_vigente_sin_tocarla(self, admin, administrador, empresa, comunas):
        geocerca = Geocerca.objects.create(
            empresa=empresa,
            nombre="SCL",
            poligono=Polygon(((-70.8, -33.4), (-70.78, -33.4), (-70.78, -33.38), (-70.8, -33.4))),
        )
        oriente = zona(admin)
        aeropuerto = admin.post(
            url("tarifa-zona-list"),
            {"nombre": "Aeropuerto", "tipo": "AREA", "geocerca": geocerca.pk},
            format="json",
        ).data
        recargo = admin.post(
            url("tarifa-recargo-list"),
            {"nombre": "Silla de bebé", "tipo": "FIJO", "valor": 3000, "aplica": "DESPACHO"},
            format="json",
        ).data
        admin.post(
            url("tarifa-precio-list"),
            {
                "origen_zona": aeropuerto["id"],
                "destino_zona": oriente["id"],
                "precio": 23000,
                "recargos": [recargo["id"]],
            },
            format="json",
        )
        portico = admin.post(
            url("tarifa-portico-list"),
            {"nombre": "Costanera", "valor_normal": 1000, "valor_punta": 1500, "valor_saturacion": 2000},
            format="json",
        ).data
        admin.post(
            url("tarifa-tramo-list"),
            {"zona_a": aeropuerto["id"], "zona_b": oriente["id"], "porticos": [portico["id"]]},
            format="json",
        )
        admin.post(
            url("tarifa-franja-list"),
            {"dias": [0, 1, 2, 3, 4], "desde": "07:00", "hasta": "09:30", "tipo": "PUNTA"},
            format="json",
        )
        admin.patch(url("tarifas-politica-cobro"), {"tope_ajuste": 4000}, format="json")
        # Se publica a mano (la publicación es HU-82) y se edita otra vez.
        primera = versiones.borrador(empresa.pk)
        VersionTarifa.objects.filter(pk=primera.pk).update(estado=EstadoVersion.VIGENTE)

        datos = admin.post(url("tarifas-borrador")).data
        assert datos["vigente"]["numero"] == 1 and datos["borrador"]["numero"] == 2
        segunda = versiones.borrador(empresa.pk)
        precio = PrecioFijo.objects.get(version=segunda)
        assert precio.origen_zona.version == segunda and precio.destino_zona.nombre == "Oriente"
        assert [r.nombre for r in precio.recargos.all()] == ["Silla de bebé"]
        assert list(precio.recargos.values_list("version", flat=True)) == [segunda.pk]
        assert list(
            Zona.objects.get(version=segunda, nombre="Oriente").comunas.values_list("codigo", flat=True)
        ) == ["13114"]
        tramo = TramoPeaje.objects.get(version=segunda)
        assert tramo.zona_a.version == segunda and [p.nombre for p in tramo.porticos.all()] == ["Costanera"]
        assert PoliticaCobro.objects.get(version=segunda).tope_ajuste == 4000
        assert Regla.objects.filter(version=segunda, es_general=True).count() == 1

        # Editar el borrador no cambia la vigente.
        nuevo = admin.get(url("tarifa-precio-list")).data[0]
        assert (
            admin.patch(
                url("tarifa-precio-detail", nuevo["id"]), {"precio": 25000}, format="json"
            ).status_code
            == 200
        )
        assert PrecioFijo.objects.get(version=primera).precio == 23000
        assert admin.get(url("tarifa-precio-list") + "?version=vigente").data[0]["precio"] == 23000
        # Un id de la vigente no se edita: hay que hacerlo en el borrador.
        vigente = PrecioFijo.objects.get(version=primera)
        assert (
            admin.patch(url("tarifa-precio-detail", vigente.pk), {"precio": 1}, format="json").status_code
            == 404
        )

    def test_historial_de_versiones(self, admin, empresa):
        admin.post(url("tarifas-borrador"))
        (version,) = admin.get(url("tarifas-versiones")).data
        assert version["numero"] == 1 and version["estado"] == "BORRADOR" and version["creada_por"]


# --- Contenido ------------------------------------------------------------------------------------


class TestZonas:
    def test_por_comunas_y_por_area(self, admin, empresa, otra_empresa, comunas):
        datos = zona(admin, "Oriente", ("13114", "13120"))
        assert sorted(datos["comunas"]) == ["13114", "13120"]
        sin = admin.post(
            url("tarifa-zona-list"), {"nombre": "Vacía", "tipo": "COMUNAS", "comunas": []}, format="json"
        )
        assert "comunas" in sin.data
        repetida = admin.post(
            url("tarifa-zona-list"),
            {"nombre": "oriente", "tipo": "COMUNAS", "comunas": ["13101"]},
            format="json",
        )
        assert "nombre" in repetida.data
        ajena = Geocerca.objects.create(
            empresa=otra_empresa, nombre="X", poligono=Polygon(((0, 0), (1, 0), (1, 1), (0, 0)))
        )
        assert (
            "geocerca"
            in admin.post(
                url("tarifa-zona-list"),
                {"nombre": "Área", "tipo": "AREA", "geocerca": ajena.pk},
                format="json",
            ).data
        )
        assert (
            "geocerca"
            in admin.post(url("tarifa-zona-list"), {"nombre": "Área", "tipo": "AREA"}, format="json").data
        )

    def test_una_zona_en_uso_se_borra_con_sus_precios(self, admin, comunas):
        oriente = zona(admin)
        admin.post(
            url("tarifa-precio-list"),
            {"origen_comuna": "13101", "destino_zona": oriente["id"], "precio": 9000},
            format="json",
        )
        assert admin.delete(url("tarifa-zona-detail", oriente["id"])).status_code == 204
        assert not PrecioFijo.objects.exists()


class TestPreciosFijos:
    def test_ruta_comuna_o_zona_y_sin_repetir(self, admin, empresa, otra_empresa, comunas):
        van = CategoriaVehiculo.objects.create(empresa=empresa, nombre="Van")
        ajena = CategoriaVehiculo.objects.create(empresa=otra_empresa, nombre="Van")
        base = {"origen_comuna": "13101", "destino_comuna": "13123", "precio": 20000}
        creado = admin.post(url("tarifa-precio-list"), base, format="json")
        assert (
            creado.status_code == 201
            and creado.data["origen_nombre"] == "Santiago"
            and creado.data["ambos_sentidos"]
        )
        assert "precio" in admin.post(url("tarifa-precio-list"), base, format="json").data
        assert (
            admin.post(url("tarifa-precio-list"), {**base, "categoria": van.pk}, format="json").status_code
            == 201
        )
        assert (
            "categoria"
            in admin.post(url("tarifa-precio-list"), {**base, "categoria": ajena.pk}, format="json").data
        )
        assert (
            "origen"
            in admin.post(
                url("tarifa-precio-list"), {"destino_comuna": "13123", "precio": 1}, format="json"
            ).data
        )
        ambos = {
            "origen_comuna": "13101",
            "origen_zona": zona(admin)["id"],
            "destino_comuna": "13123",
            "precio": 1,
        }
        assert "origen" in admin.post(url("tarifa-precio-list"), ambos, format="json").data
        assert admin.post(url("tarifa-precio-list"), {**base, "precio": -5}, format="json").status_code == 400

    def test_borrar_queda_auditado(self, admin, empresa, comunas):
        creado = admin.post(
            url("tarifa-precio-list"),
            {"origen_comuna": "13101", "destino_comuna": "13123", "precio": 20000},
            format="json",
        ).data
        admin.delete(url("tarifa-precio-detail", creado["id"]))
        registro = Auditoria.objects.filter(accion="BORRAR_PRECIO").get()
        assert registro.datos_previos["antes"]["precio"] == 20000


class TestRecargos:
    @pytest.mark.parametrize(
        "datos,campo",
        [
            (
                {"nombre": "Maleta extra", "tipo": "POR_UNIDAD", "valor": 1000, "aplica": "AUTOMATICO"},
                "unidad",
            ),
            ({"nombre": "Nocturno", "tipo": "PORCENTAJE", "valor": 2000, "aplica": "AUTOMATICO"}, "valor"),
            ({"nombre": "Peaje", "tipo": "COSTO_REAL", "valor": 0, "aplica": "AUTOMATICO"}, "aplica"),
            (
                {
                    "nombre": "Silla",
                    "tipo": "FIJO",
                    "valor": 3000,
                    "aplica": "DESPACHO",
                    "condiciones": [{"dato": "maletas", "operador": "mayor", "valor": 2}],
                },
                "condiciones",
            ),
            (
                {
                    "nombre": "Nocturno",
                    "tipo": "PORCENTAJE",
                    "valor": 20,
                    "aplica": "AUTOMATICO",
                    "condiciones": [{"dato": "luna", "operador": "es", "valor": 1}],
                },
                "condiciones",
            ),
        ],
    )
    def test_validaciones(self, admin, datos, campo):
        respuesta = admin.post(url("tarifa-recargo-list"), datos, format="json")
        assert respuesta.status_code == 400 and campo in respuesta.data

    def test_automatico_con_condicion(self, admin):
        datos = {
            "nombre": "Nocturno",
            "tipo": "PORCENTAJE",
            "valor": 20,
            "aplica": "AUTOMATICO",
            "condiciones": [{"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]}],
        }
        assert admin.post(url("tarifa-recargo-list"), datos, format="json").status_code == 201
        assert "nombre" in admin.post(url("tarifa-recargo-list"), datos, format="json").data


class TestReglas:
    def regla(self, admin, **extra):
        datos = {"nombre": "Van grande", "formula": "KM_TIEMPO", "parametros": KM_TIEMPO, **extra}
        return admin.post(url("tarifa-regla-list"), datos, format="json")

    def test_crear_validar_y_reordenar(self, admin, empresa, comunas):
        uno = self.regla(
            admin, condiciones=[{"dato": "pasajeros", "operador": "mayor_igual", "valor": 5}]
        ).data
        dos = self.regla(
            admin,
            nombre="Convenio B",
            formula="HEREDADA",
            parametros={"porcentaje": -10},
            pasa_sobre_precios_fijos=True,
        ).data
        assert (uno["orden"], dos["orden"]) == (1, 2)
        lista = admin.get(url("tarifa-regla-list")).data
        assert [r["nombre"] for r in lista] == ["Van grande", "Convenio B", "Regla general"]
        reordenada = admin.post(url("tarifa-regla-reordenar"), {"ids": [dos["id"], uno["id"]]}, format="json")
        assert [r["nombre"] for r in reordenada.data] == ["Convenio B", "Van grande", "Regla general"]
        assert (
            admin.post(url("tarifa-regla-reordenar"), {"ids": [uno["id"]]}, format="json").status_code == 400
        )
        assert "REORDENAR_REGLA" in acciones(versiones.borrador(empresa.pk))

    @pytest.mark.parametrize(
        "extra,campo",
        [
            ({"parametros": {"banderazo": 1500}}, "parametros"),
            ({"formula": "MAGIA"}, "formula"),
            (
                {"condiciones": [{"dato": "origen_zona", "operador": "es", "valor": "Inexistente"}]},
                "condiciones",
            ),
            ({"minimo": 9000, "maximo": 1000}, "maximo"),
            ({"vigente_desde": "2026-09-20", "vigente_hasta": "2026-09-17"}, "vigente_hasta"),
            ({"descuento_tipo": "PORCENTAJE"}, "descuento_valor"),
            ({"descuento_tipo": "PORCENTAJE", "descuento_valor": 150}, "descuento_valor"),
        ],
    )
    def test_validaciones(self, admin, extra, campo):
        respuesta = self.regla(admin, **extra)
        assert respuesta.status_code == 400 and campo in respuesta.data

    def test_la_regla_general_no_se_borra_ni_lleva_condiciones(self, admin, empresa):
        admin.post(url("tarifas-borrador"))
        general = Regla.objects.get(es_general=True)
        detalle = url("tarifa-regla-detail", general.pk)
        assert admin.delete(detalle).status_code == 400
        condicion = [{"dato": "pasajeros", "operador": "mayor", "valor": 1}]
        assert "condiciones" in admin.patch(detalle, {"condiciones": condicion}, format="json").data
        assert "activa" in admin.patch(detalle, {"activa": False}, format="json").data
        assert (
            "pasa_sobre_precios_fijos"
            in admin.patch(detalle, {"pasa_sobre_precios_fijos": True}, format="json").data
        )
        completada = admin.patch(detalle, {"parametros": KM_TIEMPO, "minimo": 6000}, format="json")
        assert completada.status_code == 200 and completada.data["es_general"]


class TestPoliticas:
    def test_peajes_fijo_pide_monto(self, admin):
        assert (
            "monto_fijo" in admin.patch(url("tarifas-politica-peajes"), {"modo": "FIJO"}, format="json").data
        )
        datos = admin.patch(
            url("tarifas-politica-peajes"),
            {"modo": "FIJO", "monto_fijo": 2000, "paga": "EMPRESA"},
            format="json",
        ).data
        assert (datos["modo"], datos["paga"]) == ("FIJO", "EMPRESA")
        assert admin.get(url("tarifas-politica-peajes")).data["monto_fijo"] == 2000

    def test_sin_tarifa_la_politica_no_existe(self, admin):
        assert admin.get(url("tarifas-politica-cobro")).status_code == 404

    def test_cobro_y_motivos(self, admin):
        datos = admin.put(
            url("tarifas-politica-cobro"),
            {
                "fuente_km": "GPS",
                "ajuste_conductor": "CON_MOTIVO",
                "tope_ajuste": 5000,
                "redondeo": 500,
                "despachador_puede_publicar": False,
                "motivos_ajuste": ["Tiempo  de espera", "Desvío"],
                "espera_aprobacion_min": 5,
            },
            format="json",
        ).data
        assert datos["motivos_ajuste"] == ["Tiempo de espera", "Desvío"] and datos["fuente_km"] == "GPS"
        repetidos = admin.patch(
            url("tarifas-politica-cobro"), {"motivos_ajuste": ["Desvío", "desvío"]}, format="json"
        )
        assert "motivos_ajuste" in repetidos.data

    def test_solo_el_administrador_decide_si_el_despachador_publica(self, panel, admin, empresa):
        admin.post(url("tarifas-borrador"))
        despachador = con_modulo(empresa, Modulo.TARIFAS)
        panel.force_authenticate(despachador)
        assert (
            panel.patch(
                url("tarifas-politica-cobro"), {"despachador_puede_publicar": True}, format="json"
            ).status_code
            == 403
        )
        assert (
            panel.patch(url("tarifas-politica-cobro"), {"tope_ajuste": 3000}, format="json").status_code
            == 200
        )
        assert panel.get(url("tarifas")).data["puede_publicar"] is False
        # La opción vale cuando está en la tarifa vigente.
        borrador = versiones.borrador(empresa.pk)
        PoliticaCobro.objects.filter(version=borrador).update(despachador_puede_publicar=True)
        assert panel.get(url("tarifas")).data["puede_publicar"] is False
        VersionTarifa.objects.filter(pk=borrador.pk).update(estado=EstadoVersion.VIGENTE)
        assert panel.get(url("tarifas")).data["puede_publicar"] is True


class TestPeajes:
    def test_porticos_tramos_y_franjas(self, admin, comunas):
        a, b = zona(admin, "Aeropuerto", ("13101",)), zona(admin, "Oriente")
        p = admin.post(
            url("tarifa-portico-list"),
            {"nombre": "Costanera", "valor_normal": 1, "valor_punta": 2, "valor_saturacion": 3},
            format="json",
        ).data
        assert (
            "nombre"
            in admin.post(
                url("tarifa-portico-list"),
                {"nombre": "costanera", "valor_normal": 1, "valor_punta": 2, "valor_saturacion": 3},
                format="json",
            ).data
        )
        assert (
            admin.post(
                url("tarifa-tramo-list"),
                {"zona_a": a["id"], "zona_b": b["id"], "porticos": [p["id"]]},
                format="json",
            ).status_code
            == 201
        )
        inverso = admin.post(
            url("tarifa-tramo-list"),
            {"zona_a": b["id"], "zona_b": a["id"], "porticos": [p["id"]]},
            format="json",
        )
        assert "zona_b" in inverso.data
        assert (
            "porticos"
            in admin.post(
                url("tarifa-tramo-list"),
                {"zona_a": a["id"], "zona_b": a["id"], "porticos": []},
                format="json",
            ).data
        )
        franja = {"dias": [4, 0, 0], "desde": "07:00", "hasta": "09:00", "tipo": "PUNTA"}
        assert "dias" in admin.post(url("tarifa-franja-list"), franja, format="json").data
        assert (
            "hasta"
            in admin.post(
                url("tarifa-franja-list"), {**franja, "dias": [0], "hasta": "06:00"}, format="json"
            ).data
        )
        assert admin.post(url("tarifa-franja-list"), {**franja, "dias": [4, 0]}, format="json").data[
            "dias"
        ] == [0, 4]


# --- Condiciones y fórmulas -------------------------------------------------------------------------


CTX = Contexto(
    zonas={"Oriente"}, comunas={"13101"}, convenios={7}, categorias={3}, canales={"WEB", "TELEFONO"}
)


@pytest.mark.parametrize(
    "condicion,esperado",
    [
        ({"dato": "origen_comuna", "operador": "es", "valor": "13101"}, None),
        ({"dato": "origen_comuna", "operador": "es", "valor": ""}, "Elige una comuna"),
        ({"dato": "origen_zona", "operador": "es", "valor": ""}, "Elige una zona"),
        ({"dato": "destino_zona", "operador": "en", "valor": ["Oriente"]}, None),
        ({"dato": "destino_zona", "operador": "en", "valor": []}, "al menos un valor"),
        ({"dato": "destino_zona", "operador": "es", "valor": ["Oriente"]}, "un solo valor"),
        ({"dato": "origen_comuna", "operador": "es", "valor": "99999"}, "Comuna desconocida"),
        ({"dato": "distancia_km", "operador": "mayor", "valor": 40}, None),
        ({"dato": "distancia_km", "operador": "entre", "valor": [40, 10]}, "no puede ser mayor"),
        ({"dato": "distancia_km", "operador": "entre", "valor": [1]}, "dos valores"),
        ({"dato": "pasajeros", "operador": "mayor", "valor": 2.5}, "mayor o igual a cero"),
        ({"dato": "dia_semana", "operador": "en", "valor": [5, 6]}, None),
        ({"dato": "dia_semana", "operador": "en", "valor": [7]}, "de 0 (lunes)"),
        ({"dato": "horario", "operador": "entre", "valor": ["22:00", "06:00"]}, None),
        ({"dato": "horario", "operador": "entre", "valor": ["22:00", "22:00"]}, "dos horas distintas"),
        ({"dato": "feriado", "operador": "es", "valor": "si"}, "sí o no"),
        ({"dato": "fecha", "operador": "entre", "valor": ["09-17", "09-20"]}, None),
        ({"dato": "fecha", "operador": "entre", "valor": ["2026-09-17", "09-20"]}, "mismo formato"),
        ({"dato": "fecha", "operador": "entre", "valor": ["17-09", "20-09"]}, "AAAA-MM-DD"),
        ({"dato": "convenio", "operador": "es", "valor": 7}, None),
        ({"dato": "convenio", "operador": "existe", "valor": "x"}, "sí o no"),
        ({"dato": "convenio", "operador": "es", "valor": 8}, "Convenio desconocido"),
        ({"dato": "canal", "operador": "es", "valor": ""}, "Elige un canal"),
        ({"dato": "canal", "operador": "es", "valor": "FAX"}, "Canal desconocido"),
        ({"dato": "categoria", "operador": "es", "valor": 4}, "Categoría de vehículo"),
        ({"dato": "tipo_reserva", "operador": "es", "valor": "POR_HORA"}, None),
        ({"dato": "tipo_reserva", "operador": "es", "valor": "OTRA"}, "Tipo de reserva"),
        ({"dato": "maletas", "operador": "contiene", "valor": 1}, "no sirve para"),
        ({"dato": "maletas", "valor": 1}, "dato, operador y valor"),
    ],
)
def test_condiciones(condicion, esperado):
    errores = errores_condiciones([condicion], CTX)
    if esperado is None:
        assert errores == []
    else:
        assert len(errores) == 1 and errores[0].startswith("Condición 1:") and esperado in errores[0]


def test_condiciones_no_lista():
    assert errores_condiciones({"dato": 1}, CTX) == ["Las condiciones deben ser una lista."]


@pytest.mark.parametrize(
    "formula,parametros,esperado",
    [
        ("FIJO", {"precio": 12000}, []),
        ("FIJO", {"precio": -1}, ["monto entero"]),
        ("KM", {"banderazo": 1000}, ["Falta «por km»"]),
        ("KM_TIEMPO", {"banderazo": 1000, "por_km": 600}, ["Falta «por minuto»"]),
        ("POR_HORA", {"por_hora": 18000, "minimo_horas": 2, "fraccion_min": 30}, []),
        ("POR_HORA", {"por_hora": 18000, "fraccion_min": 7}, ["dividir la hora"]),
        ("POR_HORA", {"por_hora": 18000, "minimo_horas": 0}, ["mayor o igual a 1"]),
        ("HEREDADA", {"porcentaje": -10}, []),
        ("HEREDADA", {"porcentaje": 0}, ["distinto de 0"]),
        (
            "TRAMOS",
            {
                "tramos": [
                    {"desde_km": 0, "hasta_km": 40, "por_km": 1000},
                    {"desde_km": 40, "hasta_km": None, "por_km": 700},
                ]
            },
            [],
        ),
        (
            "TRAMOS",
            {"tramos": [{"desde_km": 0, "hasta_km": 40, "por_km": 1000}, {"desde_km": 45, "por_km": 700}]},
            ["sin huecos"],
        ),
        (
            "TRAMOS",
            {"tramos": [{"desde_km": 0, "por_km": 1000}, {"desde_km": 0, "hasta_km": 10, "por_km": 700}]},
            ["solo el último"],
        ),
        ("TRAMOS", {"tramos": [{"desde_km": 0, "hasta_km": 0, "por_km": 1}]}, ["mayor que «desde»"]),
        ("TRAMOS", {"tramos": []}, ["al menos un tramo"]),
        ("TRAMOS", {"tramos": [{"desde_km": "0"}]}, ["Tramo 1"]),
        (
            "TABLA",
            {"filas": [{"origen": {"zona": "Oriente"}, "destino": {"comuna": "13101"}, "precio": 9000}]},
            [],
        ),
        (
            "TABLA",
            {"filas": [{"origen": {"zona": "Otra"}, "destino": {"comuna": "13101"}, "precio": 9000}]},
            ["conocida"],
        ),
        (
            "TABLA",
            {"filas": [{"origen": {"zona": "Oriente"}, "destino": {"comuna": "13101"}, "precio": "x"}]},
            ["monto entero"],
        ),
        ("TABLA", {"filas": [], "sin_ruta": "NADA"}, ["GENERAL o RECHAZAR", "al menos una ruta"]),
        ("MAGIA", {}, ["desconocida"]),
        ("FIJO", [], ["objeto"]),
    ],
)
def test_formulas(formula, parametros, esperado):
    errores = errores_formula(formula, parametros, CTX)
    assert len(errores) == len(esperado)
    for error, parte in zip(errores, esperado, strict=True):
        assert parte in error


# --- Excel ----------------------------------------------------------------------------------------


def planilla(filas: list[list]) -> SimpleUploadedFile:
    libro = Workbook()
    for fila in filas:
        libro.active.append(fila)
    salida = io.BytesIO()
    libro.save(salida)
    return SimpleUploadedFile("tarifa.xlsx", salida.getvalue())


class TestExcel:
    ENCABEZADO = ["Desde", "Hasta", "Precio", "Ambos sentidos", "Categoría"]

    def test_precios_informe_por_fila_y_todo_o_nada(self, admin, empresa, comunas):
        zona(admin)
        CategoriaVehiculo.objects.create(empresa=empresa, nombre="Van")
        filas = [
            self.ENCABEZADO,
            ["Santiago", "Zona Oriente", 23000, "Sí", "Todos"],
            ["santiago", "Oriente", "$32.000", "Si", "van"],
            ["Nunoa", "13123", 16000.0, "No", ""],
            [None, None, None, None, None],
            ["Marte", "Santiago", "barato", "quizás", "Bus"],
            ["Santiago", "Zona Oriente", 1, "Sí", ""],
        ]
        informe = admin.post(
            url("tarifa-precio-importar"), {"archivo": planilla(filas)}, format="multipart"
        ).data
        assert (informe["validas"], informe["con_errores"], informe["guardadas"]) == (3, 2, 0)
        malas = {f["fila"]: f["errores"] for f in informe["filas"] if f["errores"]}
        assert set(malas) == {6, 7}
        assert len(malas[6]) == 4
        assert malas[7] == ["Ruta repetida en el archivo (fila 2)."]
        confirmada = admin.post(
            url("tarifa-precio-importar"), {"archivo": planilla(filas), "confirmar": True}, format="multipart"
        )
        assert confirmada.status_code == 400 and not PrecioFijo.objects.exists()

        buenas = planilla(filas[:4])
        datos = admin.post(
            url("tarifa-precio-importar"), {"archivo": buenas, "confirmar": True}, format="multipart"
        ).data
        assert datos["guardadas"] == 3
        assert sorted(PrecioFijo.objects.values_list("precio", flat=True)) == [16000, 23000, 32000]
        assert not PrecioFijo.objects.get(precio=16000).ambos_sentidos
        # Volver a importar actualiza la misma ruta, sin duplicar.
        admin.post(
            url("tarifa-precio-importar"),
            {
                "archivo": planilla([self.ENCABEZADO, ["Santiago", "Oriente", 24000, "", ""]]),
                "confirmar": True,
            },
            format="multipart",
        )
        assert PrecioFijo.objects.count() == 3 and PrecioFijo.objects.filter(precio=24000).exists()
        assert "IMPORTAR_PRECIO" in acciones(versiones.borrador(empresa.pk))

        exportado = admin.get(url("tarifa-precio-exportar"))
        assert exportado["Content-Type"].startswith("application/vnd.openxmlformats")
        hoja = load_workbook(io.BytesIO(exportado.content)).active
        assert [c.value for c in hoja[1]] == self.ENCABEZADO
        assert hoja["C2"].number_format == '"$"#,##0'
        assert {r[0] for r in hoja.iter_rows(min_row=2, values_only=True)} == {"Santiago", "Ñuñoa"}
        assert "Zona Oriente" in {r[1] for r in hoja.iter_rows(min_row=2, values_only=True)}

    @pytest.mark.parametrize(
        "archivo,mensaje",
        [
            (SimpleUploadedFile("a.xlsx", b"no es excel"), "no es una planilla"),
            (None, "Faltan columnas"),
            ("vacia", "no tiene filas"),
        ],
    )
    def test_archivos_que_no_sirven(self, admin, archivo, mensaje):
        if archivo is None:
            archivo = planilla([["Origen", "Destino"]])
        elif archivo == "vacia":
            archivo = planilla([self.ENCABEZADO])
        respuesta = admin.post(url("tarifa-precio-importar"), {"archivo": archivo}, format="multipart")
        assert respuesta.status_code == 400 and mensaje.lower() in str(respuesta.data["archivo"]).lower()

    def test_porticos(self, admin, empresa):
        filas = [
            ["Nombre", "Normal", "Punta", "Saturación"],
            ["Costanera  Norte", 1040, 1560, 2080],
            ["Vespucio", "x", 1, 1],
            ["", 1, 1, 1],
        ]
        informe = admin.post(
            url("tarifa-portico-importar"), {"archivo": planilla(filas)}, format="multipart"
        ).data
        assert informe["con_errores"] == 2
        filas = [filas[0], filas[1], ["Vespucio Sur", 900, 1300, 1800], ["vespucio sur", 1, 1, 1]]
        informe = admin.post(
            url("tarifa-portico-importar"), {"archivo": planilla(filas)}, format="multipart"
        ).data
        assert "repetido" in informe["filas"][2]["errores"][0]
        filas = filas[:3]
        assert (
            admin.post(
                url("tarifa-portico-importar"),
                {"archivo": planilla(filas), "confirmar": True},
                format="multipart",
            ).data["guardadas"]
            == 2
        )
        filas[1][1] = 1100
        admin.post(
            url("tarifa-portico-importar"),
            {"archivo": planilla(filas), "confirmar": True},
            format="multipart",
        )
        assert (
            Portico.objects.get(nombre="Costanera Norte").valor_normal == 1100
            and Portico.objects.count() == 2
        )
        hoja = load_workbook(io.BytesIO(admin.get(url("tarifa-portico-exportar")).content)).active
        assert hoja.max_row == 3

    def test_exportar_sin_tarifa(self, admin):
        assert admin.get(url("tarifa-precio-exportar")).status_code == 404
        assert admin.get(url("tarifa-portico-exportar")).status_code == 404


# --- Feriados, categorías, comunas ---------------------------------------------------------------------


class TestFeriados:
    def test_crear_listar_y_borrar_con_auditoria(self, admin, empresa):
        creado = admin.post(
            url("tarifa-feriado-list"), {"fecha": "2026-12-08", "nombre": "Aniversario"}, format="json"
        )
        assert creado.status_code == 201
        assert (
            "fecha"
            in admin.post(
                url("tarifa-feriado-list"), {"fecha": "2026-12-08", "nombre": "Otro"}, format="json"
            ).data
        )
        assert len(admin.get(url("tarifa-feriado-list")).data) == 1
        assert admin.delete(url("tarifa-feriado-detail", creado.data["id"])).status_code == 204
        assert not FeriadoEmpresa.objects.exists()
        assert list(
            Auditoria.objects.filter(entidad="EMPRESA").order_by("pk").values_list("accion", flat=True)
        ) == [
            "CREAR_FERIADO",
            "BORRAR_FERIADO",
        ]


class TestCategorias:
    def test_crud_en_uso_y_vehiculo(self, admin, empresa, otra_empresa, comunas):
        lista = url("categoria-vehiculo-list")
        van = admin.post(lista, {"nombre": "  Van  "}, format="json").data
        assert van["nombre"] == "Van"
        assert "nombre" in admin.post(lista, {"nombre": "van"}, format="json").data
        vehiculo = VehiculoFactory(empresa=empresa)
        assert (
            admin.patch(url("vehiculo-detail", vehiculo.pk), {"categoria": van["id"]}, format="json").data[
                "categoria_nombre"
            ]
            == "Van"
        )
        ajena = CategoriaVehiculo.objects.create(empresa=otra_empresa, nombre="Ejecutivo")
        assert (
            admin.patch(
                url("vehiculo-detail", vehiculo.pk), {"categoria": ajena.pk}, format="json"
            ).status_code
            == 400
        )
        assert admin.delete(url("categoria-vehiculo-detail", van["id"])).status_code == 409
        Vehiculo.objects.filter(pk=vehiculo.pk).update(categoria=None)
        admin.post(
            url("tarifa-precio-list"),
            {"origen_comuna": "13101", "destino_comuna": "13123", "precio": 1, "categoria": van["id"]},
            format="json",
        )
        assert admin.delete(url("categoria-vehiculo-detail", van["id"])).status_code == 409
        PrecioFijo.objects.all().delete()
        assert (
            admin.patch(
                url("categoria-vehiculo-detail", van["id"]), {"activa": False}, format="json"
            ).status_code
            == 200
        )
        assert admin.delete(url("categoria-vehiculo-detail", van["id"])).status_code == 204
        acciones_empresa = set(Auditoria.objects.filter(entidad="EMPRESA").values_list("accion", flat=True))
        assert {"CREAR_CATEGORIA", "EDITAR_CATEGORIA", "BORRAR_CATEGORIA"} <= acciones_empresa

    def test_crear_vehiculo_con_categoria(self, admin, empresa):
        van = CategoriaVehiculo.objects.create(empresa=empresa, nombre="Van")
        datos = {
            "patente": "ABCD12",
            "marca_modelo": "Hyundai H1",
            "anio": 2022,
            "capacidad": 7,
            "categoria": van.pk,
        }
        assert admin.post(url("vehiculo-list"), datos, format="json").data["categoria"] == van.pk

    def test_despachador_con_tarifas_o_vehiculos(self, panel, empresa):
        for modulos, esperado in (([Modulo.TARIFAS], 200), ([Modulo.VEHICULOS], 200), ([Modulo.MAPA], 403)):
            panel.force_authenticate(con_modulo(empresa, *modulos))
            assert panel.get(url("categoria-vehiculo-list")).status_code == esperado


def test_comunas_con_busqueda_sin_tildes(admin, comunas):
    assert len(admin.get(url("tarifas-comunas")).data) == 4
    assert [c["nombre"] for c in admin.get(url("tarifas-comunas") + "?q=nunoa").data] == ["Ñuñoa"]


def test_el_convenio_de_la_empresa_vale_en_las_condiciones(admin, empresa, otra_empresa):
    propio, ajeno = ConvenioFactory(empresa=empresa), ConvenioFactory(empresa=otra_empresa)
    base = {"nombre": "Convenio", "formula": "HEREDADA", "parametros": {"porcentaje": -10}}
    for convenio, esperado in ((propio, 201), (ajeno, 400)):
        condiciones = [{"dato": "convenio", "operador": "es", "valor": convenio.pk}]
        respuesta = admin.post(
            url("tarifa-regla-list"),
            {**base, "nombre": f"C{convenio.pk}", "condiciones": condiciones},
            format="json",
        )
        assert respuesta.status_code == esperado


# --- Comando de comunas ---------------------------------------------------------------------------------


def _geojson(tmp_path, rasgos):
    archivo = tmp_path / "comunas.geojson"
    archivo.write_text(json.dumps({"type": "FeatureCollection", "features": rasgos}), encoding="utf-8")
    return str(archivo)


CUADRADO = {
    "type": "Polygon",
    "coordinates": [[[-70.7, -33.5], [-70.6, -33.5], [-70.6, -33.4], [-70.7, -33.5]]],
}


def test_cargar_comunas(tmp_path):
    rasgos = [
        {"type": "Feature", "properties": {"CUT": 13101, "COMUNA": "Santiago"}, "geometry": CUADRADO},
        {
            "type": "Feature",
            "properties": {"CUT": "13123", "COMUNA": "Providencia"},
            "geometry": {"type": "MultiPolygon", "coordinates": [CUADRADO["coordinates"]]},
        },
    ]
    archivo = _geojson(tmp_path, rasgos)
    salida = io.StringIO()
    call_command(
        "cargar_comunas",
        archivo,
        "--campo-codigo",
        "CUT",
        "--campo-nombre",
        "COMUNA",
        "--region",
        "Metropolitana",
        stdout=salida,
    )
    assert "2 nuevas" in salida.getvalue()
    santiago = Comuna.objects.get(codigo="13101")
    assert santiago.geometria.geom_type == "MultiPolygon" and santiago.region == "Metropolitana"
    call_command(
        "cargar_comunas",
        archivo,
        "--campo-codigo",
        "CUT",
        "--campo-nombre",
        "COMUNA",
        "--region",
        "RM",
        stdout=salida,
    )
    assert "2 actualizadas" in salida.getvalue() and Comuna.objects.get(codigo="13101").region == "RM"


@pytest.mark.parametrize(
    "contenido,mensaje",
    [
        ({"type": "FeatureCollection", "features": []}, "FeatureCollection"),
        (
            {
                "type": "FeatureCollection",
                "features": [{"properties": {"codigo": "1"}, "geometry": CUADRADO}],
            },
            "falta",
        ),
        (
            {
                "type": "FeatureCollection",
                "features": [
                    {
                        "properties": {"codigo": "1", "nombre": "X", "region": "Y"},
                        "geometry": {"type": "Point", "coordinates": [0, 0]},
                    }
                ],
            },
            "geometría inválida",
        ),
    ],
)
def test_cargar_comunas_errores(tmp_path, contenido, mensaje):
    archivo = tmp_path / "malo.geojson"
    archivo.write_text(json.dumps(contenido), encoding="utf-8")
    with pytest.raises(CommandError, match=mensaje):
        call_command("cargar_comunas", str(archivo))
    with pytest.raises(CommandError, match="No se pudo leer"):
        call_command("cargar_comunas", str(tmp_path / "no-existe.geojson"))


def test_geocercas_de_la_empresa_para_las_zonas_de_area(admin, empresa, otra_empresa):
    cuadro = Polygon(((-70.8, -33.4), (-70.7, -33.4), (-70.7, -33.3), (-70.8, -33.4)), srid=4326)
    propia = Geocerca.objects.create(empresa=empresa, nombre="SCL", poligono=cuadro)
    Geocerca.objects.create(empresa=otra_empresa, nombre="Ajena", poligono=cuadro)
    assert admin.get(url("tarifas-geocercas")).data == [{"id": propia.pk, "nombre": "SCL"}]
