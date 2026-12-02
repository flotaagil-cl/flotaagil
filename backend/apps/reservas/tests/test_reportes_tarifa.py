"""CC-28 (HU-88, CP-85): «Traslados con detalle de cobro», columnas de tarifa en los reportes y el Excel
«Traslados y caja» (hojas, encabezados, totales, formatos, 31 días y datos personales mínimos)."""

import io
import time
from datetime import timedelta

import pytest
from django.urls import reverse
from django.utils import timezone
from openpyxl import load_workbook

from apps.flota.models import CierreCaja, MotivoTerminoTurno, Turno
from apps.flota.tests.test_mi_turno import chofer, finalizado  # noqa: F401
from apps.reservas import cotizacion
from apps.reservas.models import (
    AplicadoPor,
    Canal,
    CotizacionViaje,
    EstadoCotizacion,
    EstadoLinea,
    EstadoViaje,
    LineaCobro,
    MetodoPago,
    PagoViaje,
    TipoLinea,
    Viaje,
)
from apps.reservas.reporte_excel import FORMATOS, armar_excel
from apps.reservas.tests.fabricas import ConductorFactory, ConvenioFactory, ViajeFactory
from apps.reservas.tests.test_cotizacion import publicar

from .test_reportes import leer_csv, periodo, ruta

pytestmark = pytest.mark.django_db
HOY = timezone.localdate
PESOS = FORMATOS["pesos"]


@pytest.fixture
def api(cliente, administrador):
    cliente.force_authenticate(administrador)
    return cliente


def con_tarifa(conductor, monto, metodo=MetodoPago.EFECTIVO, **cambios):
    viaje = finalizado(conductor, 60, monto=monto, metodo=metodo, recogida_en=timezone.now(), **cambios)
    cotizacion.cotizar(viaje, fijar=True)
    return viaje


def ajuste(viaje, monto, usuario, *, pendiente=False):
    return cotizacion._ajuste(viaje.cotizacion, monto, "Tiempo de espera", None, usuario, pendiente=pendiente)


@pytest.fixture
def escenario(chofer, administrador):  # noqa: F811
    """Tarifa de $12.000: uno justo, uno con ajuste de $2.000, uno con $2.000 de menos y uno anterior."""
    publicar(administrador)
    justo = con_tarifa(chofer, 12000)
    con_ajuste = con_tarifa(chofer, 14000)
    ajuste(con_ajuste, 2000, chofer.usuario)
    de_menos = con_tarifa(chofer, 10000, metodo=MetodoPago.TARJETA)
    anterior = finalizado(chofer, 30, monto=9000, tarifa=9000, recogida_en=timezone.now())
    return justo, con_ajuste, de_menos, anterior


def excel(api, **parametros):
    respuesta = api.get(reverse("reporte-excel"), {**periodo(), **parametros})
    assert respuesta.status_code == 200, respuesta.content
    return load_workbook(io.BytesIO(respuesta.content)), respuesta


def encabezados(hoja) -> list:
    return [c.value for c in hoja[1]]


def fila_de(hoja, valor, columna=1):
    for fila in hoja.iter_rows(min_row=2):
        if fila[columna - 1].value == valor:
            return {titulo: celda for titulo, celda in zip(encabezados(hoja), fila, strict=True)}
    raise AssertionError(f"{valor} no está en {hoja.title}")


def ultima(hoja) -> list:
    return [c.value for c in hoja[hoja.max_row]]


class TestTraslados:
    def test_un_viaje_por_fila_contra_su_tarifa(self, api, escenario):
        justo, con_ajuste, de_menos, anterior = escenario
        datos = api.get(ruta("traslados"), periodo()).json()
        filas = {f["id"]: f for f in datos["filas"]}
        assert filas[justo.pk]["precio_desde"] == "Regla general"
        assert (filas[justo.pk]["segun_tarifa"], filas[justo.pk]["diferencia"]) == (12000, 0)
        assert (filas[con_ajuste.pk]["ajustes"], filas[con_ajuste.pk]["diferencia"]) == (2000, 2000)
        assert (filas[de_menos.pk]["metodo"], filas[de_menos.pk]["diferencia"]) == ("Tarjeta", -2000)
        assert filas[anterior.pk]["precio_desde"] == "Sin tarifa (anterior)"
        assert filas[anterior.pk]["segun_tarifa"] is None and filas[anterior.pk]["cobrado"] == 9000
        assert " → " in filas[justo.pk]["ruta"]
        assert datos["totales"] == {
            "id": 4,
            "segun_tarifa": 36000,
            "peajes": 0,
            "ajustes": 2000,
            "cobrado": 45000,
            "diferencia": 0,
        }
        assert datos["metricas"] == {
            "cobrado": 45000,
            "segun_tarifa": 36000,
            "peajes": 0,
            "ajustes": 2000,
            "cobrado_de_menos": 2000,
        }

    def test_solo_los_finalizados_con_recogida_en_el_periodo(self, api, chofer):  # noqa: F811
        ViajeFactory(empresa=chofer.usuario.empresa, estado=EstadoViaje.EN_CAMINO)
        ayer = finalizado(chofer, 60, recogida_en=timezone.now() - timedelta(days=1))
        assert api.get(ruta("traslados"), periodo()).json()["count"] == 0
        assert api.get(ruta("traslados"), periodo(1)).json()["filas"][0]["id"] == ayer.pk

    def test_los_otros_reportes_no_traen_metricas(self, api, escenario):
        assert "metricas" not in api.get(ruta("historial"), periodo()).json()

    def test_el_csv_de_traslados_trae_sus_columnas(self, api, escenario):
        filas = leer_csv(api.get(ruta("traslados", "-csv"), periodo()))
        assert filas[0] == [
            "Reserva",
            "Recogida",
            "Conductor",
            "Ruta",
            "Precio desde",
            "Según tarifa",
            "Peajes",
            "Ajustes",
            "Cobrado",
            "Método",
            "Diferencia",
        ]
        assert len(filas) == 6  # encabezado, 4 viajes y totales
        assert filas[-1][0] == "4" and filas[-1][8] == "45000"


class TestColumnasDeTarifa:
    def test_liquidacion_y_facturacion(self, api, escenario, chofer):  # noqa: F811
        fila = api.get(ruta("liquidacion"), {"desde": HOY().isoformat(), "hasta": HOY().isoformat()}).json()
        totales = fila["totales"]
        assert (totales["viajes"], totales["con_tarifa"], totales["segun_tarifa"]) == (4, 3, 36000)
        assert (totales["ajustes"], totales["sin_motivo"]) == (2000, -2000)
        titulos = [c["titulo"] for c in fila["columnas"]]
        assert titulos[-4:] == [
            "Viajes con tarifa",
            "Según tarifa",
            "Ajustes con motivo",
            "Diferencia sin motivo",
        ]
        assert all("solo_pantalla" not in c for c in fila["columnas"])
        convenio = ConvenioFactory(empresa=chofer.usuario.empresa)
        con_tarifa(chofer, 12000, metodo=MetodoPago.CONVENIO, convenio=convenio, canal=Canal.CONVENIO)
        factura = api.get(ruta("facturacion"), periodo()).json()["filas"][0]
        assert (factura["con_tarifa"], factura["segun_tarifa"], factura["sin_motivo"]) == (1, 12000, 0)

    def test_historial(self, api, escenario):
        _, _, de_menos, anterior = escenario
        filas = {f["id"]: f for f in api.get(ruta("historial"), periodo()).json()["filas"]}
        assert filas[de_menos.pk]["precio_desde"] == "Regla general"
        assert (filas[de_menos.pk]["segun_tarifa"], filas[de_menos.pk]["diferencia"]) == (12000, -2000)
        assert filas[anterior.pk]["precio_desde"] == "Sin tarifa (anterior)"
        assert filas[anterior.pk]["diferencia"] is None

    @pytest.mark.parametrize("tipo", ["liquidacion", "facturacion", "historial"])
    def test_el_csv_sigue_igual(self, api, escenario, tipo):
        """DC-104: las columnas de tarifa son de la pantalla; el CSV no cambia."""
        encabezado = leer_csv(api.get(ruta(tipo, "-csv"), periodo()))[0]
        assert not {"Según tarifa", "Precio desde", "Ajustes", "Viajes con tarifa"} & set(encabezado)
        assert encabezado[-1] in {"Monto de cierres forzados", "Calificación"}


class TestExcel:
    def test_hojas_encabezados_totales_y_formatos(self, api, escenario):
        _, _, de_menos, anterior = escenario
        libro, respuesta = excel(api, hojas=["traslados", "detalle", "cierres", "resumen", "tarifas"])
        assert respuesta["Content-Type"].startswith(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
        dia = HOY().isoformat()
        assert f'filename="flotaagil-traslados-{dia}_{dia}.xlsx"' in respuesta["Content-Disposition"]
        assert libro.sheetnames == [
            "Traslados",
            "Detalle de cobro",
            "Cierres de caja",
            "Resumen",
            "Tarifas usadas",
        ]
        hoja = libro["Traslados"]
        assert encabezados(hoja)[:4] == ["Reserva", "Creada", "Recogida", "Fin"]
        assert hoja.freeze_panes == "A2"
        assert hoja.auto_filter.ref == f"A1:AJ{hoja.max_row - 1}"
        fila = fila_de(hoja, de_menos.pk)
        assert (fila["Cobrado"].value, fila["Cobrado"].number_format) == (10000, PESOS)
        assert (fila["Según tarifa"].value, fila["Diferencia sin motivo"].value) == (12000, -2000)
        assert (fila["Método de pago"].value, fila["Origen del precio"].value) == ("Tarjeta", "Regla general")
        assert fila["Versión de tarifa"].value == 1
        recogida = timezone.localtime(de_menos.recogida_en).replace(tzinfo=None)
        assert abs(fila["Recogida"].value - recogida) < timedelta(seconds=1)
        assert fila["Recogida"].number_format == FORMATOS["fecha_hora"]
        assert fila_de(hoja, anterior.pk)["Origen del precio"].value == "Sin tarifa (anterior)"
        assert fila_de(hoja, anterior.pk)["Según tarifa"].value is None
        total = ultima(hoja)
        titulos = encabezados(hoja)
        assert total[0] == "Total, 4 reservas"
        assert total[titulos.index("Cobrado")] == 45000
        assert total[titulos.index("Según tarifa")] == 36000
        assert hoja.cell(row=hoja.max_row, column=1).font.bold

    def test_por_defecto_sin_tarifas_usadas(self, api, escenario):
        libro, _ = excel(api)
        assert libro.sheetnames == ["Traslados", "Detalle de cobro", "Cierres de caja", "Resumen"]
        libro, _ = excel(api, hojas="resumen")
        assert libro.sheetnames == ["Resumen"]

    def test_detalle_de_cobro(self, api, escenario, chofer, administrador):  # noqa: F811
        _, con_ajuste, de_menos, _ = escenario
        pendiente = ajuste(de_menos, -2000, chofer.usuario, pendiente=True)
        LineaCobro.objects.filter(pk=pendiente.pk).update(comprobante="comprobantes/x.jpg")
        hoja = excel(api, hojas="detalle")[0]["Detalle de cobro"]
        filas = [[c.value for c in f] for f in hoja.iter_rows(min_row=2, max_row=hoja.max_row - 1)]
        ajustes = [f for f in filas if f[1] == "Ajuste"]
        assert [(f[0], f[4], f[5], f[7], f[8]) for f in ajustes] == [
            (con_ajuste.pk, 2000, "Conductor", "No", "Aplicado"),
            (de_menos.pk, -2000, "Conductor", "Sí", "Pendiente de aprobación"),
        ]
        assert ultima(hoja)[0] == "Total aplicado"
        assert ultima(hoja)[4] == 12000 * 3 + 2000  # el pendiente no cuenta
        assert hoja.cell(row=2, column=5).number_format == PESOS

    def test_cierres_de_caja(self, api, chofer, administrador):  # noqa: F811
        publicar(administrador)
        turno = Turno.objects.create(
            conductor=chofer,
            hora_inicio=timezone.now() - timedelta(hours=8),
            hora_termino=timezone.now() - timedelta(minutes=5),
            motivo_termino=MotivoTerminoTurno.CONDUCTOR,
        )
        viaje = con_tarifa(chofer, 14000, turno=turno)
        ajuste(viaje, 2000, chofer.usuario)
        CierreCaja.objects.create(
            turno=turno,
            monto_registrado=14000,
            monto_rendido=13000,
            diferencia=-1000,
            debia_cobrar=12000,
            diferencia_tarifa=2000,
            observacion="Faltaron mil",
            responsable=administrador,
        )
        hoja = excel(api, hojas="cierres")[0]["Cierres de caja"]
        fila = fila_de(hoja, turno.pk, columna=4)
        assert (fila["Debía cobrar"].value, fila["Registrado"].value, fila["Ajustes"].value) == (
            12000,
            14000,
            2000,
        )
        assert (fila["A rendir"].value, fila["Rendido"].value, fila["Diferencia"].value) == (
            14000,
            13000,
            -1000,
        )
        assert (fila["Observación"].value, fila["Responsable"].value) == (
            "Faltaron mil",
            administrador.nombre,
        )
        assert ultima(hoja)[0] == "Total, 1 cierres"
        otro = ConductorFactory(usuario__empresa=chofer.usuario.empresa)
        filtrada = excel(api, hojas="cierres", conductor=otro.pk)[0]["Cierres de caja"]
        assert filtrada.max_row == 2  # encabezado y totales

    def test_resumen(self, api, escenario):
        hoja = excel(api, hojas="resumen")[0]["Resumen"]
        filas = [[c.value for c in f] for f in hoja.iter_rows(min_row=2)]
        grupos = {(f[0], f[1]) if not hasattr(f[1], "date") else (f[0], "día"): f[2:] for f in filas}
        assert grupos[("Día", "día")] == [4, 36000, 0, 2000, 45000, -2000]
        assert grupos[("Método de pago", "Tarjeta")] == [1, 12000, 0, 0, 10000, -2000]
        assert grupos[("Origen del precio", "Sin tarifa (anterior)")] == [1, 0, 0, 0, 9000, 0]
        assert grupos[("Convenio", "Sin convenio")][0] == 4
        assert filas[-1] == ["Total del período", None, 4, 36000, 0, 2000, 45000, -2000]
        assert hoja.cell(row=2, column=2).number_format == FORMATOS["fecha"]

    def test_tarifas_usadas(self, api, escenario):
        hoja = excel(api, hojas="tarifas")[0]["Tarifas usadas"]
        filas = [[c.value for c in f] for f in hoja.iter_rows(min_row=2)]
        elementos = {f[2] for f in filas}
        assert {"Cobro del conductor", "Peajes", "Regla"} <= elementos
        regla = next(f for f in filas if f[2] == "Regla")
        assert (regla[0], regla[3], regla[5]) == (1, "Regla general (general)", 12000)

    def test_sin_telefono_ni_correo_del_pasajero(self, api, escenario):
        pasajero = escenario[0].pasajero
        pasajero.telefono = "+56911112222"
        pasajero.save(update_fields=["telefono"])
        Viaje.objects.filter(pk=escenario[0].pk).update(pasajero_correo="pasajero@ejemplo.test")
        libro, _ = excel(api, hojas=["traslados", "detalle", "resumen", "tarifas"])
        textos = {str(c.value) for hoja in libro for fila in hoja.iter_rows() for c in fila if c.value}
        assert pasajero.nombre in textos
        assert not any("11112222" in t or "@ejemplo.test" in t for t in textos)

    def test_un_texto_no_se_vuelve_formula(self, api, chofer):  # noqa: F811
        finalizado(chofer, 60, origen_dir='=HYPERLINK("http://x","clic")')
        hoja = excel(api, hojas="traslados")[0]["Traslados"]
        celda = hoja.cell(row=2, column=encabezados(hoja).index("Origen") + 1)
        assert celda.value.startswith("=HYPERLINK") and celda.data_type == "s"

    def test_filtros_y_otra_empresa(self, api, escenario, chofer, otra_empresa):  # noqa: F811
        ajeno = ConductorFactory(usuario__empresa=otra_empresa)
        finalizado(ajeno, 60, recogida_en=timezone.now())
        hoja = excel(api, hojas="traslados")[0]["Traslados"]
        assert hoja.max_row == 6  # encabezado, 4 viajes y totales
        otro = ConductorFactory(usuario__empresa=chofer.usuario.empresa)
        assert excel(api, hojas="traslados", conductor=otro.pk)[0]["Traslados"].max_row == 2

    def test_hasta_31_dias(self, api):
        hoy = HOY()
        rango = {"desde": (hoy - timedelta(days=30)).isoformat(), "hasta": hoy.isoformat()}
        assert api.get(reverse("reporte-excel"), rango).status_code == 200
        rango["desde"] = (hoy - timedelta(days=31)).isoformat()
        respuesta = api.get(reverse("reporte-excel"), rango)
        assert respuesta.status_code == 400
        assert "31 días" in respuesta.json()["hasta"][0]

    def test_validaciones(self, api):
        assert api.get(reverse("reporte-excel"), {**periodo(), "hojas": "otra"}).status_code == 400
        respuesta = api.get(reverse("reporte-excel"), {"desde": "2026-12-02", "hasta": "2026-12-01"})
        assert respuesta.status_code == 400

    def test_solo_el_administrador(self, cliente, despachador):
        assert cliente.get(reverse("reporte-excel")).status_code == 401
        cliente.force_authenticate(despachador)
        assert cliente.get(reverse("reporte-excel")).status_code == 403


def _mes_grande(conductor, viajes: int) -> None:
    """Un mes sintético: `viajes` finalizados con precio guardado y sus líneas, repartidos en 31 días."""
    base = ViajeFactory(empresa=conductor.usuario.empresa, conductor=conductor, estado=EstadoViaje.FINALIZADO)
    campos = {
        f.attname: getattr(base, f.attname)
        for f in Viaje._meta.concrete_fields
        if f.attname not in {"id", "creado_en"}
    }
    base.delete()  # solo sirvió de molde
    inicio = timezone.now() - timedelta(days=30)
    nuevos = Viaje.objects.bulk_create(
        Viaje(**{**campos, "recogida_en": inicio + timedelta(minutes=14 * i)}) for i in range(viajes)
    )
    ahora = timezone.now()
    PagoViaje.objects.bulk_create(
        PagoViaje(viaje=v, metodo=MetodoPago.EFECTIVO, monto=12000 + (i % 3) * 1000)
        for i, v in enumerate(nuevos)
    )
    cotizaciones = CotizacionViaje.objects.bulk_create(
        CotizacionViaje(
            viaje=v,
            estado=EstadoCotizacion.FIJA,
            origen="GENERAL",
            nombre="Regla general",
            base=12000,
            subtotal=12000,
            total_calculado=12000,
            calculada_en=ahora,
            fijada_en=ahora,
        )
        for v in nuevos
    )
    LineaCobro.objects.bulk_create(
        linea
        for i, c in enumerate(cotizaciones)
        for linea in (
            LineaCobro(cotizacion=c, tipo=TipoLinea.BASE, concepto="Regla general", monto=12000),
            *(
                [
                    LineaCobro(
                        cotizacion=c,
                        tipo=TipoLinea.AJUSTE,
                        concepto="Tiempo de espera",
                        monto=1000,
                        motivo="Tiempo de espera",
                        aplicado_por=AplicadoPor.CONDUCTOR,
                        estado=EstadoLinea.APLICADO,
                    )
                ]
                if i % 3 == 1
                else []
            ),
        )
    )


def test_un_mes_grande_en_menos_de_15_segundos(chofer, administrador):  # noqa: F811
    """SLA-03 (DC-96): un mes con 3.000 viajes, todas las hojas."""
    _mes_grande(chofer, 3000)
    hoy = HOY()
    filtros = {"desde": hoy - timedelta(days=30), "hasta": hoy}
    inicio = time.monotonic()
    contenido = armar_excel(
        chofer.usuario.empresa_id, filtros, ["traslados", "detalle", "cierres", "resumen", "tarifas"]
    )
    segundos = time.monotonic() - inicio
    libro = load_workbook(io.BytesIO(contenido), read_only=True)
    assert sum(1 for _ in libro["Traslados"].iter_rows()) == 3000 + 2
    assert segundos < 15, f"El Excel tardó {segundos:.1f} s"
