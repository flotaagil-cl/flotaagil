"""CC-28 (HU-87, CP-84): el cierre de caja contra la tarifa: debía cobrar, ajustes, peajes, reembolso y
bloqueos."""

from datetime import timedelta

import pytest
from django.urls import reverse
from django.utils import timezone

from apps.auditoria.models import Auditoria
from apps.flota import caja_tarifa, turnos
from apps.flota.models import CierreCaja, MotivoTerminoTurno, Turno
from apps.flota.tests.test_mi_turno import chofer, finalizado  # noqa: F401
from apps.reservas import cotizacion
from apps.reservas.models import AplicadoPor, EstadoLinea, LineaCobro, MetodoPago, TipoLinea
from apps.reservas.tests.test_cotizacion import KM_TIEMPO, publicar

pytestmark = pytest.mark.django_db


@pytest.fixture
def turno(chofer):  # noqa: F811
    return Turno.objects.create(
        conductor=chofer,
        hora_inicio=timezone.now() - timedelta(hours=8),
        hora_termino=timezone.now() - timedelta(minutes=5),
        motivo_termino=MotivoTerminoTurno.CONDUCTOR,
    )


def con_tarifa(conductor, turno, monto, metodo=MetodoPago.EFECTIVO, **cambios):
    viaje = finalizado(conductor, 60, monto=monto, metodo=metodo, turno=turno, **cambios)
    cotizacion.cotizar(viaje, fijar=True)
    return viaje


def ajuste(viaje, monto, usuario, *, pendiente=False):
    return cotizacion._ajuste(viaje.cotizacion, monto, "Tiempo de espera", None, usuario, pendiente=pendiente)


class TestResumen:
    def test_debia_cobrar_ajustes_y_diferencia_sin_motivo(self, chofer, turno, administrador):  # noqa: F811
        publicar(administrador)  # $12.000 por viaje
        con_tarifa(chofer, turno, 12000)
        con_ajuste = con_tarifa(chofer, turno, 14000)
        ajuste(con_ajuste, 2000, chofer.usuario)
        con_tarifa(chofer, turno, 10000, metodo=MetodoPago.TARJETA)  # $2.000 de menos sin motivo
        finalizado(chofer, 30, monto=9000, turno=turno, tarifa=9000)  # anterior a la tarifa: no cuenta
        datos = caja_tarifa.resumen(turno.pk)
        assert (datos["con_tarifa"], datos["debia_cobrar"], datos["cobrado_con_tarifa"]) == (3, 36000, 36000)
        assert (datos["ajustes"], datos["diferencia_tarifa"], datos["sin_motivo"]) == (2000, 0, -2000)
        assert datos["debia_efectivo"] == 12000 + 14000
        assert datos["ajustes_detalle"][0]["monto"] == 2000
        assert caja_tarifa.bloqueo(datos) is None

    def test_peajes_de_costo_real_que_paga_el_pasajero(self, chofer, turno, administrador):  # noqa: F811
        publicar(administrador, peajes={"modo": "COSTO_REAL"})
        viaje = con_tarifa(chofer, turno, 15000)
        LineaCobro.objects.create(
            cotizacion=viaje.cotizacion,
            tipo=TipoLinea.PEAJE,
            concepto="Peajes pagados",
            monto=3000,
            aplicado_por=AplicadoPor.CONDUCTOR,
        )
        datos = caja_tarifa.resumen(turno.pk)
        assert (datos["segun_tarifa"], datos["peajes_pasajero"], datos["debia_cobrar"]) == (
            12000,
            3000,
            15000,
        )
        assert (datos["reembolso"], datos["reembolso_peajes"]) == ("NO_APLICA", 0)


class TestCierre:
    def test_no_se_cierra_con_ajustes_pendientes(self, chofer, turno, administrador):  # noqa: F811
        publicar(administrador)
        ajuste(con_tarifa(chofer, turno, 20000), 8000, chofer.usuario, pendiente=True)
        with pytest.raises(turnos.ConflictoTurno) as error:
            turnos.cerrar_caja(
                turno.pk,
                empresa_id=turno.conductor.usuario.empresa_id,
                monto_rendido=20000,
                observacion=None,
                usuario=administrador,
            )
        assert error.value.get_codes() == "ajustes_pendientes"

    def test_no_se_cierra_con_viajes_sin_km(self, chofer, turno, administrador):  # noqa: F811
        publicar(administrador, formula="KM_TIEMPO", parametros=KM_TIEMPO)
        con_tarifa(chofer, turno, 9000)
        with pytest.raises(turnos.ConflictoTurno) as error:
            turnos.cerrar_caja(
                turno.pk,
                empresa_id=turno.conductor.usuario.empresa_id,
                monto_rendido=9000,
                observacion=None,
                usuario=administrador,
            )
        assert error.value.get_codes() == "viajes_sin_km"

    def test_peajes_de_la_empresa_se_descuentan_de_lo_que_rinde(self, chofer, turno, administrador):  # noqa: F811
        publicar(
            administrador, peajes={"modo": "COSTO_REAL", "paga": "EMPRESA", "reembolso": "DESCUENTO_EN_CAJA"}
        )
        viaje = con_tarifa(chofer, turno, 12000)
        LineaCobro.objects.create(
            cotizacion=viaje.cotizacion,
            tipo=TipoLinea.PEAJE,
            concepto="Peajes pagados",
            monto=3000,
            aplicado_por=AplicadoPor.CONDUCTOR,
        )
        cierre = turnos.cerrar_caja(
            turno.pk,
            empresa_id=turno.conductor.usuario.empresa_id,
            monto_rendido=9000,
            observacion=None,
            usuario=administrador,
        )
        assert (cierre.monto_registrado, cierre.reembolso_peajes, cierre.diferencia) == (12000, 3000, 0)
        assert (cierre.debia_cobrar, cierre.diferencia_tarifa) == (12000, 0)
        registro = Auditoria.objects.get(accion="CIERRE_CAJA", entidad_id=turno.pk)
        assert registro.datos_previos["reembolso_peajes"] == 3000

    def test_pago_aparte_se_informa_y_no_se_descuenta(self, chofer, turno, administrador):  # noqa: F811
        publicar(administrador, peajes={"modo": "COSTO_REAL", "paga": "EMPRESA", "reembolso": "PAGO_APARTE"})
        viaje = con_tarifa(chofer, turno, 12000)
        LineaCobro.objects.create(
            cotizacion=viaje.cotizacion,
            tipo=TipoLinea.PEAJE,
            concepto="Peajes pagados",
            monto=3000,
            aplicado_por=AplicadoPor.CONDUCTOR,
            estado=EstadoLinea.APLICADO,
        )
        datos = caja_tarifa.resumen(turno.pk)
        assert (datos["reembolso"], datos["reembolso_peajes"], caja_tarifa.descuento_en_caja(datos)) == (
            "PAGO_APARTE",
            3000,
            0,
        )

    def test_sin_tarifa_el_cierre_sigue_como_antes(self, chofer, turno, administrador):  # noqa: F811
        finalizado(chofer, 30, monto=9000, turno=turno, tarifa=9000)
        cierre = turnos.cerrar_caja(
            turno.pk,
            empresa_id=turno.conductor.usuario.empresa_id,
            monto_rendido=9000,
            observacion=None,
            usuario=administrador,
        )
        assert (cierre.debia_cobrar, cierre.diferencia_tarifa, cierre.reembolso_peajes) == (None, None, 0)


def test_la_api_trae_el_resumen_y_el_comprobante_se_ve_desde_caja(
    panel,
    chofer,  # noqa: F811
    turno,
    administrador,
    empresa,
):
    publicar(administrador)
    viaje = con_tarifa(chofer, turno, 12000)
    panel.force_authenticate(administrador)
    fila = panel.get(reverse("turnos-por-cerrar")).data[0]
    assert (fila["tarifa"]["debia_cobrar"], fila["tarifa"]["con_tarifa"]) == (12000, 1)
    respuesta = panel.post(
        reverse("turno-cierre-caja", args=[turno.pk]), {"monto_rendido": 11000}, format="json"
    )
    assert respuesta.status_code == 400
    assert "lo que debía rendir" in str(respuesta.data["observacion"])
    assert CierreCaja.objects.count() == 0
    assert viaje.cotizacion.lineas.exists()
