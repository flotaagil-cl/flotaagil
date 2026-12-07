"""CC-28 (HU-82, CP-78 y CP-79): validar, simular y publicar la tarifa (con la base de datos)."""

from datetime import date, timedelta

import pytest
from django.contrib.gis.geos import MultiPolygon, Point, Polygon
from django.urls import reverse
from django.utils import timezone

from apps.aeropuerto.models import Geocerca
from apps.auditoria.models import Auditoria
from apps.cuentas.models import Modulo
from apps.cuentas.tests.fabricas import UsuarioFactory
from apps.reservas.tests.fabricas import ViajeFactory
from apps.tarifas import publicacion, servicios, versiones
from apps.tarifas.models import (
    Comuna,
    EstadoVersion,
    FeriadoEmpresa,
    PoliticaCobro,
    PoliticaPeajes,
    Portico,
    PrecioFijo,
    Recargo,
    Regla,
    VersionTarifa,
    Zona,
)

pytestmark = pytest.mark.django_db

KM_TIEMPO = {"banderazo": 1500, "por_km": 700, "por_minuto": 150}


def cuadro(x, y, lado=0.02):
    return Polygon(((x, y), (x + lado, y), (x + lado, y + lado), (x, y + lado), (x, y)), srid=4326)


@pytest.fixture
def comunas(db):
    # Cuadrados sintéticos, uno al lado del otro: no son los límites reales.
    datos = {"13123": ("Providencia", -70.62), "13101": ("Santiago", -70.66), "13124": ("Pudahuel", -70.80)}
    return {
        codigo: Comuna.objects.create(
            codigo=codigo,
            nombre=nombre,
            region="Metropolitana",
            geometria=MultiPolygon(cuadro(x, -33.44), srid=4326),
        )
        for codigo, (nombre, x) in datos.items()
    }


@pytest.fixture
def admin(panel, administrador):
    panel.force_authenticate(administrador)
    return panel


def tarifa_lista(usuario, comunas, empresa):
    """Borrador con regla general completa, zona de área Aeropuerto y un precio fijo hacia Providencia."""
    borrador = versiones.obtener_borrador(usuario)
    Regla.objects.filter(version=borrador, es_general=True).update(parametros=KM_TIEMPO, minimo=6000)
    geocerca = Geocerca.objects.create(empresa=empresa, nombre="SCL", poligono=cuadro(-70.80, -33.40))
    aeropuerto = Zona.objects.create(version=borrador, nombre="Aeropuerto", tipo="AREA", geocerca=geocerca)
    PrecioFijo.objects.create(
        version=borrador, origen_zona=aeropuerto, destino_comuna=comunas["13123"], precio=20000
    )
    Recargo.objects.create(
        version=borrador,
        nombre="Retiro en aeropuerto",
        tipo="FIJO",
        valor=3000,
        aplica="AUTOMATICO",
        condiciones=[{"dato": "origen_zona", "operador": "es", "valor": "Aeropuerto"}],
    )
    PoliticaCobro.objects.filter(version=borrador).update(redondeo=500)
    return borrador


class TestServicios:
    def test_comuna_y_zonas_de_un_punto(self, administrador, comunas, empresa):
        borrador = tarifa_lista(administrador, comunas, empresa)
        Zona.objects.create(version=borrador, nombre="Centro", tipo="COMUNAS").comunas.set([comunas["13101"]])
        en_scl = Point(-70.79, -33.39, srid=4326)
        assert servicios.comuna_de(Point(-70.65, -33.43, srid=4326)) == "13101"
        assert servicios.comuna_de(Point(-70.0, -33.0, srid=4326)) is None
        assert servicios.zonas_de(borrador, "13101", Point(-70.65, -33.43, srid=4326)) == {"Centro"}
        assert servicios.zonas_de(borrador, None, en_scl) == {"Aeropuerto"}

    def test_feriados_nacionales_y_de_la_empresa(self, empresa):
        assert servicios.es_feriado(empresa.pk, date(2026, 9, 18))
        assert not servicios.es_feriado(empresa.pk, date(2026, 11, 10))
        FeriadoEmpresa.objects.create(empresa=empresa, fecha=date(2026, 11, 10), nombre="Aniversario")
        assert servicios.es_feriado(empresa.pk, date(2026, 11, 10))

    def test_una_version_publicada_se_carga_una_vez(
        self, administrador, comunas, empresa, django_assert_num_queries
    ):
        borrador = tarifa_lista(administrador, comunas, empresa)
        assert servicios.cargar(borrador).precios[0].precio == 20000
        publicacion.publicar(administrador)
        borrador.refresh_from_db()
        primera = servicios.cargar(borrador)
        with django_assert_num_queries(0):
            assert servicios.cargar(borrador) is primera


class TestValidar:
    def test_la_primera_version_no_se_publica_sin_completar_la_regla_general(self, admin):
        admin.post(reverse("tarifas-borrador"))
        revision = admin.get(reverse("tarifas-validar")).data
        assert [e["donde"] for e in revision["errores"]] == ["Regla general"] * 3
        respuesta = admin.post(reverse("tarifas-publicar"), {}, format="json")
        assert respuesta.status_code == 400 and respuesta.data["errores"]
        assert versiones.vigente(admin.handler._force_user.empresa_id) is None

    def test_avisos(self, admin, administrador, comunas, empresa):
        borrador = tarifa_lista(administrador, comunas, empresa)
        Regla.objects.create(
            version=borrador,
            nombre="Fiestas Patrias",
            orden=1,
            formula="HEREDADA",
            parametros={"porcentaje": 15},
            condiciones=[{"dato": "fecha", "operador": "entre", "valor": ["09-17", "09-20"]}],
        )
        Regla.objects.create(
            version=borrador,
            nombre="Al aeropuerto",
            orden=2,
            formula="FIJO",
            parametros={"precio": 1},
            condiciones=[
                {"dato": "origen_zona", "operador": "es", "valor": "Aeropuerto"},
                {"dato": "destino_comuna", "operador": "en", "valor": ["13123"]},
            ],
        )
        Regla.objects.create(
            version=borrador, nombre="Todo", orden=3, formula="FIJO", parametros={"precio": 1}
        )
        Regla.objects.create(
            version=borrador, nombre="Nunca", orden=4, formula="FIJO", parametros={"precio": 1}
        )
        aeropuerto = Zona.objects.get(version=borrador, nombre="Aeropuerto")
        PrecioFijo.objects.create(
            version=borrador, origen_comuna=comunas["13123"], destino_zona=aeropuerto, precio=21000
        )
        Portico.objects.create(
            version=borrador, nombre="Vacío", valor_normal=0, valor_punta=0, valor_saturacion=0
        )
        PoliticaPeajes.objects.filter(version=borrador).update(modo="ESTIMADOS")
        # Reservas recientes en Santiago, que no tiene precio fijo.
        ViajeFactory.create_batch(2, empresa=empresa, origen_geo=Point(-70.65, -33.43, srid=4326))
        revision = admin.get(reverse("tarifas-validar")).data
        assert revision["errores"] == []
        mensajes = {(a["donde"], a["mensaje"].split(":")[0].split(".")[0]) for a in revision["avisos"]}
        assert ("Regla «Fiestas Patrias»", "No se usa en las 2 rutas con precio por ruta") in mensajes
        assert ("Regla «Al aeropuerto»", "Nunca se usa") in mensajes
        assert ("Regla «Nunca»", "Nunca se usa") in mensajes
        assert ("Pórtico «Vacío»", "No tiene valores") in mensajes
        assert ("Peajes", "Los peajes son estimados pero no hay tramos") in mensajes
        assert any(
            a["donde"] == "Precios por ruta" and "dos sentidos" in a["mensaje"] for a in revision["avisos"]
        )
        assert any("Santiago (2)" in a["mensaje"] for a in revision["avisos"])
        assert revision["cambios"]["precios_fijos"] == {"agregados": 2, "quitados": 0, "cambiados": 0}
        # Con avisos sí se publica.
        assert admin.post(reverse("tarifas-publicar"), {}, format="json").status_code == 200

    def test_errores_de_condiciones_zonas_y_peajes(self, admin, administrador, comunas, empresa):
        borrador = tarifa_lista(administrador, comunas, empresa)
        Regla.objects.create(
            version=borrador,
            nombre="Rota",
            formula="KM",
            parametros={},
            condiciones=[{"dato": "luna", "operador": "es", "valor": 1}],
        )
        Recargo.objects.create(
            version=borrador,
            nombre="Raro",
            tipo="FIJO",
            valor=1,
            aplica="AUTOMATICO",
            condiciones=[{"dato": "origen_zona", "operador": "es", "valor": "Marte"}],
        )
        Zona.objects.create(version=borrador, nombre="Vacía", tipo="COMUNAS")
        PoliticaPeajes.objects.filter(version=borrador).update(
            modo="FIJO", monto_fijo=100, condiciones=[{"dato": "canal", "operador": "es", "valor": "FAX"}]
        )
        Regla.objects.filter(version=borrador, es_general=True).update(
            formula="HEREDADA", parametros={"porcentaje": 5}
        )
        donde = [e["donde"] for e in admin.get(reverse("tarifas-validar")).data["errores"]]
        assert donde == [
            "Regla «Rota»",
            "Regla «Rota»",
            "Regla «Rota»",
            "Regla general",
            "Recargo «Raro»",
            "Zona «Vacía»",
            "Peajes",
        ]

    def test_sin_borrador(self, admin):
        assert admin.get(reverse("tarifas-validar")).status_code == 404


class TestSimular:
    def test_desde_un_punto_del_aeropuerto(self, admin, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        datos = {
            "origen": {"lat": -33.39, "lon": -70.79},
            "destino": {"lat": -33.43, "lon": -70.61},
            "fecha_hora": "2026-11-10T15:30:00-03:00",
        }
        c = admin.post(reverse("tarifas-simular"), datos, format="json").data
        assert (c["origen_precio"], c["total"], c["version"]) == ("PRECIO_FIJO", 23000, 1)
        assert (c["origen_zonas"], c["destino_comuna"], c["feriado"]) == (["Aeropuerto"], "13123", False)
        assert [linea["concepto"] for linea in c["lineas"]] == [
            "Precio por ruta zona Aeropuerto → Providencia",
            "Retiro en aeropuerto",
        ]

    def test_por_comuna_zona_km_y_recargo_manual(self, admin, administrador, comunas, empresa):
        borrador = tarifa_lista(administrador, comunas, empresa)
        silla = Recargo.objects.create(
            version=borrador, nombre="Silla", tipo="FIJO", valor=3000, aplica="DESPACHO"
        )
        base = {
            "origen": {"comuna": "13101"},
            "destino": {"zona": "Aeropuerto"},
            "fecha_hora": "2026-09-18T15:30:00-03:00",
        }
        sin_km = admin.post(reverse("tarifas-simular"), base, format="json").data
        assert (sin_km["por_calcular"], sin_km["feriado"]) == ("Faltan los km del viaje.", True)
        datos = {**base, "km": "31.4", "minutos": 38, "recargos": [{"recargo": silla.pk}]}
        c = admin.post(reverse("tarifas-simular"), datos, format="json").data
        assert (c["origen_precio"], c["base"], c["recargos"], c["subtotal"]) == (
            "GENERAL",
            29180,
            3000,
            32500,
        )

    def test_entradas_que_no_sirven(self, admin, administrador, comunas, empresa):
        assert (
            admin.post(
                reverse("tarifas-simular"),
                {
                    "origen": {"comuna": "13101"},
                    "destino": {"comuna": "13101"},
                    "fecha_hora": "2026-11-10T10:00:00Z",
                },
                format="json",
            ).status_code
            == 404
        )
        tarifa_lista(administrador, comunas, empresa)
        malos = [
            {"origen": {"comuna": "13101", "zona": "Aeropuerto"}, "destino": {"comuna": "13101"}},
            {"origen": {"comuna": "99999"}, "destino": {"comuna": "13101"}},
            {"origen": {"zona": "Marte"}, "destino": {"comuna": "13101"}},
        ]
        for datos in malos:
            respuesta = admin.post(
                reverse("tarifas-simular"), {**datos, "fecha_hora": "2026-11-10T10:00:00Z"}, format="json"
            )
            assert respuesta.status_code == 400

    def test_contra_la_vigente(self, admin, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        publicacion.publicar(administrador)
        versiones.obtener_borrador(administrador)
        PrecioFijo.objects.filter(version=versiones.borrador(empresa.pk)).update(precio=25000)
        datos = {
            "origen": {"zona": "Aeropuerto"},
            "destino": {"comuna": "13123"},
            "fecha_hora": "2026-11-10T15:30:00-03:00",
        }
        assert admin.post(reverse("tarifas-simular"), datos, format="json").data["base"] == 25000
        vigente = admin.post(reverse("tarifas-simular"), {**datos, "version": "vigente"}, format="json").data
        assert (vigente["base"], vigente["version"]) == (20000, 1)


class TestPublicar:
    def test_inmediata_archiva_la_anterior_y_audita(self, admin, administrador, comunas, empresa):
        primera = tarifa_lista(administrador, comunas, empresa)
        datos = admin.post(reverse("tarifas-publicar"), {"nota": "Tarifa inicial"}, format="json").data
        assert (datos["vigente"]["numero"], datos["borrador"]) == (1, None)
        primera.refresh_from_db()
        assert (primera.estado, primera.publicada_por, primera.nota) == (
            EstadoVersion.VIGENTE,
            administrador,
            "Tarifa inicial",
        )
        segunda = versiones.obtener_borrador(administrador)
        PrecioFijo.objects.filter(version=segunda).update(precio=21000)
        admin.post(reverse("tarifas-publicar"), {}, format="json")
        primera.refresh_from_db()
        assert primera.estado == EstadoVersion.ARCHIVADA
        assert versiones.vigente(empresa.pk) == segunda
        registro = Auditoria.objects.get(entidad="TARIFA", entidad_id=segunda.pk, accion="PUBLICAR")
        assert registro.datos_previos["cambios"]["precios_fijos"] == {
            "agregados": 0,
            "quitados": 0,
            "cambiados": 1,
        }
        historial = admin.get(reverse("tarifas-versiones")).data
        assert [(v["numero"], v["estado"]) for v in historial] == [(2, "VIGENTE"), (1, "ARCHIVADA")]
        assert historial[0]["cambios"]["precios_fijos"]["cambiados"] == 1
        assert historial[1]["cambios"]["precios_fijos"]["agregados"] == 1

    def test_programada_se_activa_a_su_hora(self, admin, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        cerca = timezone.now() + timedelta(minutes=2)
        assert (
            "vigente_desde"
            in admin.post(
                reverse("tarifas-publicar"), {"vigente_desde": cerca.isoformat()}, format="json"
            ).data
        )
        hora = timezone.now() + timedelta(hours=2)
        datos = admin.post(
            reverse("tarifas-publicar"), {"vigente_desde": hora.isoformat()}, format="json"
        ).data
        assert (datos["programada"]["numero"], datos["vigente"], datos["borrador"]) == (1, None, None)
        # Un borrador nuevo parte de la programada.
        nuevo = versiones.obtener_borrador(administrador)
        assert PrecioFijo.objects.filter(version=nuevo).count() == 1
        otra = admin.post(
            reverse("tarifas-publicar"),
            {"vigente_desde": (hora + timedelta(hours=1)).isoformat()},
            format="json",
        )
        assert otra.status_code == 400 and "vigente_desde" in otra.data
        assert publicacion.activar_programadas(timezone.now()) == 0
        assert publicacion.activar_programadas(hora + timedelta(seconds=1)) == 1
        assert versiones.vigente(empresa.pk).numero == 1
        assert Auditoria.objects.filter(entidad="TARIFA", accion="ACTIVAR", usuario__isnull=True).exists()

    def test_cancelar_la_programada(self, admin, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        hora = (timezone.now() + timedelta(hours=1)).isoformat()
        admin.post(reverse("tarifas-publicar"), {"vigente_desde": hora}, format="json")
        datos = admin.post(reverse("tarifas-cancelar-programada")).data
        assert (datos["programada"], datos["borrador"]["numero"]) == (None, 1)
        assert admin.post(reverse("tarifas-cancelar-programada")).status_code == 400
        # Con otro borrador ya creado, la programada cancelada queda archivada.
        admin.post(reverse("tarifas-publicar"), {"vigente_desde": hora}, format="json")
        versiones.obtener_borrador(administrador)
        admin.post(reverse("tarifas-cancelar-programada"))
        assert VersionTarifa.objects.get(numero=1).estado == EstadoVersion.ARCHIVADA

    def test_publicar_inmediato_reemplaza_la_programada(self, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        publicacion.publicar(administrador, vigente_desde=timezone.now() + timedelta(hours=1))
        versiones.obtener_borrador(administrador)
        publicacion.publicar(administrador)
        assert set(VersionTarifa.objects.values_list("numero", "estado")) == {
            (1, "ARCHIVADA"),
            (2, "VIGENTE"),
        }

    def test_sin_borrador_no_hay_nada_que_publicar(self, admin):
        respuesta = admin.post(reverse("tarifas-publicar"), {}, format="json")
        assert respuesta.status_code == 400 and respuesta.data["code"] == "sin_borrador"

    def test_despachador_publica_solo_si_la_empresa_lo_permite(self, panel, administrador, comunas, empresa):
        tarifa_lista(administrador, comunas, empresa)
        despachador = UsuarioFactory(empresa=empresa, rol="DESPACHADOR", modulos=[Modulo.TARIFAS])
        panel.force_authenticate(despachador)
        assert panel.post(reverse("tarifas-publicar"), {}, format="json").status_code == 403
        assert panel.post(reverse("tarifas-cancelar-programada")).status_code == 403
        PoliticaCobro.objects.filter(version=versiones.borrador(empresa.pk)).update(
            despachador_puede_publicar=True
        )
        publicacion.publicar(administrador)
        versiones.obtener_borrador(despachador)
        assert panel.post(reverse("tarifas-publicar"), {}, format="json").status_code == 200
        assert versiones.vigente(empresa.pk).publicada_por == despachador


def test_la_tarea_de_celery_activa_las_programadas(administrador, comunas, empresa):
    from apps.tarifas.tareas import activar_programadas

    tarifa_lista(administrador, comunas, empresa)
    version = publicacion.publicar(administrador, vigente_desde=timezone.now() + timedelta(hours=1))
    VersionTarifa.objects.filter(pk=version.pk).update(vigente_desde=timezone.now() - timedelta(minutes=1))
    assert activar_programadas.apply().get() == 1
    assert versiones.vigente(empresa.pk) == version


def test_tarifa_demo_publica_la_v1_y_deja_un_borrador(comunas):
    from apps.aeropuerto.zonas import NOMBRE_ZONA_SCL
    from apps.cuentas.tests.fabricas import EmpresaFactory
    from apps.tarifas import demo

    andes = EmpresaFactory(slug="transportes-andes")
    UsuarioFactory(empresa=andes, rol="ADMINISTRADOR")
    Geocerca.objects.create(empresa=andes, nombre=NOMBRE_ZONA_SCL, poligono=cuadro(-70.80, -33.40))
    otra = EmpresaFactory(slug="taxi-pacifico")
    UsuarioFactory(empresa=otra, rol="ADMINISTRADOR")

    assert demo.cargar(andes) is True
    assert demo.cargar(andes) is False  # idempotente
    assert demo.cargar(otra) is False  # Pacífico queda sin tarifa
    vigente, borrador = versiones.vigente(andes.pk), versiones.borrador(andes.pk)
    assert (vigente.numero, borrador.numero) == (1, 2)
    zonas = set(Zona.objects.filter(version=vigente).values_list("nombre", flat=True))
    precios_vigentes = sorted(PrecioFijo.objects.filter(version=vigente).values_list("precio", flat=True))
    precios_borrador = sorted(PrecioFijo.objects.filter(version=borrador).values_list("precio", flat=True))
    assert zonas == {"Aeropuerto", "Centro / Sur", "Oriente"}
    assert (precios_vigentes, precios_borrador) == ([18000, 22000], [19000, 23000])
    assert Regla.objects.filter(version=vigente, es_general=False).count() == 2
