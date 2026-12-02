"""CC-28 (HU-86, CP-83): el cobro en la app del conductor: precio al recibir el viaje, precio final con los km
del GPS y «Mi turno» con lo que debía cobrarse y los ajustes."""

from datetime import timedelta

import pytest
from django.contrib.gis.geos import Point
from django.urls import reverse
from django.utils import timezone

from apps.flota.models import PosicionGps, Turno
from apps.flota.tests.test_mi_turno import finalizado
from apps.reservas import cotizacion
from apps.reservas.asignacion import datos_para_la_app
from apps.reservas.models import Asignacion, EstadoCotizacion, OrigenSugerencia
from apps.reservas.tests.fabricas import ViajeFactory
from apps.reservas.tests.test_cotizacion import KM_TIEMPO, a_bordo, finalizar, publicar
from apps.reservas.tests.test_ejecucion import app, chofer, url  # noqa: F401

pytestmark = pytest.mark.django_db


def test_la_asignacion_trae_el_precio(chofer, administrador):  # noqa: F811
    publicar(administrador)
    viaje = ViajeFactory(empresa=chofer.usuario.empresa, estado="ASIGNADO", conductor=chofer)
    cotizacion.cotizar(viaje, fijar=True)
    asignacion = Asignacion.objects.create(
        viaje=viaje,
        conductor=chofer,
        despachador=administrador,
        origen_sugerencia=OrigenSugerencia.values[0],
        enviada_en=timezone.now(),
    )
    datos = datos_para_la_app(asignacion)
    assert (datos["cobro"]["estado"], datos["cobro"]["total"], datos["cobro"]["nombre"]) == (
        "FIJA",
        12000,
        "Regla general",
    )


def test_sin_tarifa_la_asignacion_no_trae_cobro(chofer, administrador):  # noqa: F811
    viaje = ViajeFactory(empresa=chofer.usuario.empresa, estado="ASIGNADO", conductor=chofer, tarifa=9000)
    asignacion = Asignacion.objects.create(
        viaje=viaje,
        conductor=chofer,
        despachador=administrador,
        origen_sugerencia=OrigenSugerencia.values[0],
        enviada_en=timezone.now(),
    )
    assert datos_para_la_app(asignacion)["cobro"] is None


class TestPrecioFinal:
    def test_con_gps_fija_el_precio_y_luego_se_cobra_ese_monto(self, chofer, administrador):  # noqa: F811
        publicar(
            administrador,
            formula="KM_TIEMPO",
            parametros=KM_TIEMPO,
            fuente_km="GPS",
            ajuste_conductor="NINGUNO",
        )
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        for i, lat in enumerate([-33.43, -33.44, -33.45]):
            PosicionGps.objects.create(
                conductor=chofer,
                viaje=viaje,
                punto=Point(-70.61, lat, srid=4326),
                precision_m=10,
                registrada_en=timezone.now() - timedelta(minutes=10 - i),
            )
        cliente = app(chofer)
        cobro = cliente.post(url("precio-final", viaje)).json()["cobro"]
        assert (cobro["estado"], cobro["fuente_km"]) == ("FIJA", "GPS")
        assert finalizar(chofer, viaje, cobro["cobro_esperado"]).status_code == 200

    def test_sin_km_queda_por_calcular(self, chofer, administrador):  # noqa: F811
        publicar(administrador, formula="KM_TIEMPO", parametros=KM_TIEMPO, fuente_km="GPS")
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        cobro = app(chofer).post(url("precio-final", viaje)).json()["cobro"]
        assert cobro["estado"] == EstadoCotizacion.POR_CALCULAR

    def test_solo_con_el_pasajero_a_bordo(self, chofer, administrador):  # noqa: F811
        publicar(administrador)
        viaje = ViajeFactory(empresa=chofer.usuario.empresa, estado="EN_CAMINO", conductor=chofer)
        assert app(chofer).post(url("precio-final", viaje)).status_code == 404

    def test_sin_tarifa_responde_sin_cobro(self, chofer):  # noqa: F811
        viaje = a_bordo(chofer, tarifa=9000)
        assert app(chofer).post(url("precio-final", viaje)).json() == {"cobro": None}


def test_mi_turno_con_lo_que_debia_cobrarse_y_los_ajustes(chofer, administrador):  # noqa: F811
    publicar(administrador)
    Turno.objects.create(conductor=chofer, hora_inicio=timezone.now() - timedelta(hours=2))
    con_tarifa = finalizado(chofer, 30, monto=14000)
    cotizacion.cotizar(con_tarifa, fijar=True)
    linea = cotizacion._ajuste(
        con_tarifa.cotizacion, 2000, "Tiempo de espera", None, chofer.usuario, pendiente=True
    )
    finalizado(chofer, 10, monto=8000, tarifa=8000)  # viaje anterior a la tarifa
    datos = app(chofer).get(reverse("app-mi-turno")).json()
    filas = {f["id"]: f for f in datos["viajes"]}
    assert (filas[con_tarifa.pk]["debia"], filas[con_tarifa.pk]["ajustes"]) == (12000, 2000)
    assert filas[con_tarifa.pk]["ajuste_pendiente"] is True
    assert [f["debia"] for f in datos["viajes"] if f["id"] != con_tarifa.pk] == [None]
    assert (datos["total_debia"], datos["total_ajustes"]) == (12000, 2000)
    assert linea.estado == "PENDIENTE_APROBACION"
