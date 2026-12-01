"""CC-28 (HU-83, CP-80 a CP-82): el precio guardado en cada viaje, el cobro al finalizar y los ajustes."""

import io
from datetime import timedelta

import pytest
from django.contrib.gis.geos import Point
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from django.utils import timezone
from PIL import Image

from apps.auditoria.models import Auditoria, Entidad
from apps.cuentas.models import Modulo
from apps.cuentas.tests.fabricas import UsuarioFactory
from apps.flota.models import PosicionGps
from apps.reservas import cotizacion, estados, servicios
from apps.reservas.models import (
    Actor,
    CotizacionViaje,
    EstadoCotizacion,
    EstadoLinea,
    EstadoViaje,
    HistorialEstado,
    LineaCobro,
    OrigenPrecio,
    TipoLinea,
)
from apps.reservas.tests.fabricas import ViajeFactory
from apps.reservas.tests.test_ejecucion import app, chofer, url, viaje_de  # noqa: F401
from apps.tarifas import publicacion, versiones
from apps.tarifas.models import PoliticaCobro, PoliticaPeajes, Recargo, Regla

pytestmark = pytest.mark.django_db

E = EstadoViaje
KM_TIEMPO = {"banderazo": 1500, "por_km": 700, "por_minuto": 150}


def publicar(usuario, *, formula="FIJO", parametros=None, recargos=(), peajes=None, **politica):
    """Publica una tarifa sintética: solo la regla general, con la política de cobro dada."""
    borrador = versiones.obtener_borrador(usuario)
    Regla.objects.filter(version=borrador, es_general=True).update(
        formula=formula, parametros=parametros or {"precio": 12000}
    )
    if politica:
        PoliticaCobro.objects.filter(version=borrador).update(**politica)
    if peajes:
        PoliticaPeajes.objects.filter(version=borrador).update(**peajes)
    creados = [Recargo.objects.create(version=borrador, **datos) for datos in recargos]
    publicacion.publicar(usuario)
    borrador.refresh_from_db()
    return borrador, creados


@pytest.fixture
def api(panel, despachador):
    despachador.modulos = [Modulo.RESERVAS]
    despachador.save(update_fields=["modulos"])
    panel.force_authenticate(despachador)
    return panel


def reserva(**cambios):
    datos = {
        "pasajero": {"nombre": "Ana Pérez", "telefono": "+56 9 0000 9001"},
        "origen_dir": "Av. Providencia 1234, Providencia",
        "destino_dir": "Plaza de Armas, Santiago",
        "recogida_en": (timezone.now() + timedelta(hours=3)).isoformat(),
    }
    datos.update(cambios)
    return datos


def a_bordo(chofer, hace_min=20, **cambios):  # noqa: F811
    viaje = viaje_de(chofer, E.PASAJERO_A_BORDO, **cambios)
    HistorialEstado.objects.filter(viaje=viaje).update(creado_en=timezone.now() - timedelta(minutes=hace_min))
    return viaje


def finalizar(chofer, viaje, monto, **extra):  # noqa: F811
    return app(chofer).post(
        url("finalizar", viaje), {"metodo": "EFECTIVO", "monto": monto, **extra}, format="json"
    )


def png() -> bytes:
    salida = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(salida, "PNG")
    return salida.getvalue()


class TestCotizarReservas:
    def test_sin_tarifa_vigente_todo_sigue_como_antes(self, api):
        datos = api.post(reverse("viaje-list"), reserva(tarifa=15000), format="json").data
        assert (datos["tarifa"], datos["precio"]) == (15000, None)
        assert not CotizacionViaje.objects.exists()

    def test_la_reserva_confirmada_nace_con_precio_fijo(self, api, administrador):
        publicar(administrador)
        datos = api.post(reverse("viaje-list"), reserva(tarifa=999), format="json").data
        assert datos["tarifa"] == 12000  # espejo del total (DC-95)
        assert datos["precio"] == {
            "estado": "FIJA",
            "origen": "GENERAL",
            "nombre": "Regla general",
            "por_calcular": None,
            "total": 12000,
        }
        desglose = api.get(reverse("viaje-cotizacion", args=[datos["id"]])).data["cotizacion"]
        assert (desglose["version"], desglose["cobro_esperado"]) == (1, 12000)
        assert [(linea["tipo"], linea["monto"]) for linea in desglose["lineas"]] == [("BASE", 12000)]

    def test_pendiente_queda_estimada_y_se_fija_al_confirmar(self, administrador, empresa):
        publicar(administrador)
        viaje = ViajeFactory(empresa=empresa, estado=E.PENDIENTE_CONFIRMACION)
        cotizacion.cotizar(viaje, fijar=False)
        assert viaje.cotizacion.estado == EstadoCotizacion.ESTIMADA
        estados.transicionar(viaje, E.SOLICITADO, actor=Actor.PASAJERO)
        viaje.cotizacion.refresh_from_db()
        assert (viaje.cotizacion.estado, viaje.cotizacion.fijada_en is not None) == (
            EstadoCotizacion.FIJA,
            True,
        )

    def test_regla_por_km_sin_km_queda_por_calcular_hasta_ingresarlos(self, api, administrador):
        publicar(administrador, formula="KM_TIEMPO", parametros=KM_TIEMPO)
        datos = api.post(reverse("viaje-list"), reserva(), format="json").data
        assert (datos["tarifa"], datos["precio"]["estado"]) == (None, "POR_CALCULAR")
        assert datos["precio"]["por_calcular"]
        datos = api.patch(
            reverse("viaje-detail", args=[datos["id"]]),
            {"km_estimados": "10.0", "minutos_estimados": 20},
            format="json",
        ).data
        # 1.500 + 10 km por 700 + 20 min por 150
        assert (datos["precio"]["estado"], datos["tarifa"], datos["km_estimados"]) == ("FIJA", 11500, "10.0")
        assert CotizacionViaje.objects.get(viaje_id=datos["id"]).fuente_km == "DESPACHADOR"

    def test_un_precio_fijo_no_cambia_con_una_tarifa_nueva(self, api, administrador):  # RN-22
        publicar(administrador)
        viaje_id = api.post(reverse("viaje-list"), reserva(), format="json").data["id"]
        publicar(administrador, parametros={"precio": 18000})
        nueva = (timezone.now() + timedelta(hours=5)).isoformat()
        datos = api.patch(
            reverse("viaje-detail", args=[viaje_id]), {"recogida_en": nueva}, format="json"
        ).data
        assert datos["tarifa"] == 12000

    def test_categoria_de_otra_empresa_no_se_acepta(self, api, otra_empresa):
        from apps.flota.models import CategoriaVehiculo

        ajena = CategoriaVehiculo.objects.create(empresa=otra_empresa, nombre="Van")
        respuesta = api.post(reverse("viaje-list"), reserva(categoria_pedida=ajena.pk), format="json")
        assert respuesta.status_code == 400
        assert "categoria_pedida" in respuesta.data

    def test_si_el_calculo_falla_la_reserva_igual_se_crea(self, api, administrador, monkeypatch, caplog):
        publicar(administrador)

        def falla(*args, **kwargs):
            raise RuntimeError("sin datos")

        monkeypatch.setattr(cotizacion, "cotizar", falla)
        assert api.post(reverse("viaje-list"), reserva(), format="json").status_code == 201
        assert "No se pudo cotizar" in caplog.text


class TestKmReales:
    def _posiciones(self, chofer, viaje, latitudes):  # noqa: F811
        for i, lat in enumerate(latitudes):
            PosicionGps.objects.create(
                conductor=chofer,
                viaje=viaje,
                punto=Point(-70.61, lat, srid=4326),
                precision_m=10,
                registrada_en=timezone.now() - timedelta(minutes=10 - i),
            )

    def test_con_gps_el_precio_se_fija_al_finalizar(self, chofer, administrador):  # noqa: F811
        publicar(
            administrador,
            formula="KM_TIEMPO",
            parametros=KM_TIEMPO,
            fuente_km="GPS",
            ajuste_conductor="LIBRE",
        )
        viaje = a_bordo(chofer, km_estimados=5, minutos_estimados=15)
        cotizacion.cotizar(viaje, fijar=True)
        assert viaje.cotizacion.estado == EstadoCotizacion.ESTIMADA  # espera el recorrido real
        self._posiciones(chofer, viaje, [-33.43, -33.44, -33.45])  # ~2,2 km
        assert finalizar(chofer, viaje, 9000).status_code == 200
        viaje.cotizacion.refresh_from_db()
        fijada = viaje.cotizacion
        assert (fijada.estado, fijada.fuente_km, fijada.minutos) == (EstadoCotizacion.FIJA, "GPS", 20)
        assert 2100 < fijada.metros < 2300

    def test_sin_gps_suficiente_usa_los_km_del_despachador(self, chofer, administrador):  # noqa: F811
        publicar(
            administrador,
            formula="KM_TIEMPO",
            parametros=KM_TIEMPO,
            fuente_km="GPS",
            ajuste_conductor="LIBRE",
        )
        viaje = a_bordo(chofer, km_estimados=10, minutos_estimados=20)
        cotizacion.cotizar(viaje, fijar=True)
        self._posiciones(chofer, viaje, [-33.43])
        assert finalizar(chofer, viaje, 11500).status_code == 200
        viaje.cotizacion.refresh_from_db()
        assert (viaje.cotizacion.estado, viaje.cotizacion.fuente_km, viaje.cotizacion.total_calculado) == (
            EstadoCotizacion.FIJA,
            "DESPACHADOR",
            11500,
        )

    def test_sin_gps_ni_km_queda_por_calcular_para_el_cierre(self, chofer, administrador):  # noqa: F811
        publicar(administrador, formula="KM_TIEMPO", parametros=KM_TIEMPO, fuente_km="GPS")
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        assert finalizar(chofer, viaje, 8000).status_code == 200
        viaje.refresh_from_db()
        viaje.cotizacion.refresh_from_db()
        assert (viaje.estado, viaje.cotizacion.estado) == (E.FINALIZADO, EstadoCotizacion.POR_CALCULAR)


@pytest.fixture
def fijo(chofer, administrador):  # noqa: F811
    """Viaje a bordo con precio fijo de $12.000 y la política por defecto (con motivo, tope de $5.000)."""
    publicar(administrador)
    viaje = a_bordo(chofer)
    cotizacion.cotizar(viaje, fijar=True)
    return viaje


class TestCobroAlFinalizar:
    def test_el_monto_exacto_finaliza(self, chofer, fijo):  # noqa: F811
        assert finalizar(chofer, fijo, 12000).status_code == 200
        assert not LineaCobro.objects.filter(tipo=TipoLinea.AJUSTE).exists()

    def test_sin_ajuste_permitido_rechaza_otro_monto(self, chofer, administrador):  # noqa: F811
        publicar(administrador, ajuste_conductor="NINGUNO")
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        respuesta = finalizar(chofer, viaje, 13000)
        assert respuesta.status_code == 400
        assert "$12.000" in str(respuesta.data["monto"])

    def test_motivo_fuera_de_la_lista_se_rechaza(self, chofer, fijo):  # noqa: F811
        respuesta = finalizar(chofer, fijo, 14000, motivo="Porque sí")
        assert respuesta.status_code == 400
        assert "motivo" in respuesta.data

    def test_ajuste_con_motivo_bajo_el_tope(self, chofer, fijo):  # noqa: F811
        assert finalizar(chofer, fijo, 14000, motivo="Tiempo de espera").status_code == 200
        linea = LineaCobro.objects.get(tipo=TipoLinea.AJUSTE)
        assert (linea.monto, linea.estado, linea.motivo) == (2000, EstadoLinea.APLICADO, "Tiempo de espera")
        assert Auditoria.objects.filter(
            entidad=Entidad.VIAJE, entidad_id=fijo.pk, accion="AJUSTE_COBRO"
        ).exists()

    def test_sobre_el_tope_espera_y_el_despacho_lo_aprueba(self, chofer, fijo, api):  # noqa: F811
        respuesta = finalizar(chofer, fijo, 20000, motivo="Desvío pedido por el pasajero")
        assert (respuesta.status_code, respuesta.data["code"]) == (409, "ajuste_pendiente")
        fijo.refresh_from_db()
        assert fijo.estado == E.PASAJERO_A_BORDO
        pendientes = api.get(reverse("ajustes-pendientes")).data
        assert [(p["viaje"], p["monto"]) for p in pendientes] == [(fijo.pk, 8000)]
        # La app ve el ajuste en espera.
        cobro = app(chofer).get(reverse("app-viaje-activo")).data["viaje"]["cobro"]
        assert cobro["ajuste_pendiente"]["estado"] == "PENDIENTE_APROBACION"
        datos = api.post(
            reverse("viaje-ajuste", args=[fijo.pk, respuesta.data["linea"]]), {"aprobar": True}, format="json"
        ).data
        assert datos["cotizacion"]["cobro_esperado"] == 20000
        assert finalizar(chofer, fijo, 20000, motivo="Desvío pedido por el pasajero").status_code == 200
        assert api.get(reverse("ajustes-pendientes")).data == []

    def test_rechazado_exige_motivo_y_el_conductor_cobra_lo_de_la_tarifa(self, chofer, fijo, api):  # noqa: F811
        linea = finalizar(chofer, fijo, 20000, motivo="Tiempo de espera").data["linea"]
        ruta = reverse("viaje-ajuste", args=[fijo.pk, linea])
        assert api.post(ruta, {"aprobar": False}, format="json").status_code == 400
        assert (
            api.post(ruta, {"aprobar": False, "motivo": "No hubo espera"}, format="json").status_code == 200
        )
        assert api.post(ruta, {"aprobar": True}, format="json").status_code == 400  # ya resuelto
        rechazo = finalizar(chofer, fijo, 20000, motivo="Tiempo de espera")
        assert rechazo.status_code == 400
        assert "No hubo espera" in str(rechazo.data)
        assert finalizar(chofer, fijo, 12000).status_code == 200

    def test_vencida_la_espera_finaliza_y_el_ajuste_queda_pendiente(self, chofer, fijo):  # noqa: F811
        linea = finalizar(chofer, fijo, 20000, motivo="Tiempo de espera").data["linea"]
        LineaCobro.objects.filter(pk=linea).update(creado_en=timezone.now() - timedelta(minutes=6))
        assert finalizar(chofer, fijo, 20000, motivo="Tiempo de espera").status_code == 200
        assert LineaCobro.objects.get(pk=linea).estado == EstadoLinea.PENDIENTE_APROBACION

    def test_otro_monto_reemplaza_al_ajuste_en_espera(self, chofer, fijo):  # noqa: F811
        primera = finalizar(chofer, fijo, 20000, motivo="Tiempo de espera").data["linea"]
        segunda = finalizar(chofer, fijo, 19000, motivo="Tiempo de espera").data["linea"]
        assert primera != segunda
        assert LineaCobro.objects.get(pk=primera).estado == EstadoLinea.RECHAZADO

    def test_recargo_del_conductor_por_unidad(self, chofer, administrador):  # noqa: F811
        _, (silla,) = publicar(
            administrador,
            recargos=[
                {
                    "nombre": "Maleta extra",
                    "tipo": "POR_UNIDAD",
                    "unidad": "MALETAS",
                    "valor": 1000,
                    "aplica": "CONDUCTOR",
                }
            ],
        )
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        cobro = app(chofer).get(reverse("app-viaje-activo")).data["viaje"]["cobro"]
        assert cobro["recargos_conductor"] == [
            {"id": silla.pk, "nombre": "Maleta extra", "tipo": "POR_UNIDAD", "valor": 1000}
        ]
        respuesta = finalizar(chofer, viaje, 14000, recargos=[{"recargo": silla.pk, "cantidad": 2}])
        assert respuesta.status_code == 200
        linea = LineaCobro.objects.get(tipo=TipoLinea.RECARGO, aplicado_por="CONDUCTOR")
        assert (linea.cantidad, linea.monto) == (2, 2000)

    def test_un_recargo_que_no_es_del_conductor_se_rechaza(self, chofer, administrador):  # noqa: F811
        _, (nocturno,) = publicar(
            administrador,
            recargos=[{"nombre": "Nocturno", "tipo": "FIJO", "valor": 2000, "aplica": "DESPACHO"}],
        )
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        assert finalizar(chofer, viaje, 14000, recargos=[{"recargo": nocturno.pk}]).status_code == 400

    def test_sin_tarifa_finaliza_como_antes(self, chofer):  # noqa: F811
        viaje = a_bordo(chofer, tarifa=15000)
        assert finalizar(chofer, viaje, 17000).status_code == 200
        assert app(chofer).get(reverse("app-viaje-activo")).data["viaje"] is None


class TestPeajesYComprobante:
    @pytest.fixture
    def con_peajes(self, chofer, administrador):  # noqa: F811
        publicar(administrador, peajes={"modo": "COSTO_REAL", "requiere_comprobante": True})
        viaje = a_bordo(chofer)
        cotizacion.cotizar(viaje, fijar=True)
        return viaje

    def subir(self, chofer, viaje, contenido, nombre="boleta.png"):  # noqa: F811
        return app(chofer).post(
            url("comprobante", viaje), {"archivo": SimpleUploadedFile(nombre, contenido)}, format="multipart"
        )

    def test_peaje_real_exige_comprobante(self, chofer, con_peajes, api):  # noqa: F811
        assert finalizar(chofer, con_peajes, 15000, peajes_reales=3000).status_code == 400
        ruta = self.subir(chofer, con_peajes, png()).data["comprobante"]
        assert ruta.startswith(f"comprobantes/{con_peajes.empresa_id}/{con_peajes.pk}/")
        respuesta = finalizar(chofer, con_peajes, 15000, peajes_reales=3000, comprobante=ruta)
        assert respuesta.status_code == 200
        peaje = LineaCobro.objects.get(tipo=TipoLinea.PEAJE, aplicado_por="CONDUCTOR")
        assert (peaje.monto, peaje.comprobante) == (3000, ruta)
        foto = api.get(reverse("viaje-comprobante", args=[con_peajes.pk, peaje.pk]))
        assert (foto.status_code, foto["Content-Type"]) == (200, "image/png")

    def test_un_comprobante_de_otro_viaje_no_sirve(self, chofer, con_peajes):  # noqa: F811
        ajeno = f"comprobantes/{con_peajes.empresa_id}/999999/x.png"
        assert finalizar(chofer, con_peajes, 15000, peajes_reales=3000, comprobante=ajeno).status_code == 400

    def test_solo_acepta_fotos(self, chofer, con_peajes):  # noqa: F811
        assert self.subir(chofer, con_peajes, b"%PDF-1.4 no es foto", "boleta.pdf").status_code == 400

    def test_sin_costo_real_no_se_ingresan_peajes(self, chofer, fijo):  # noqa: F811
        assert finalizar(chofer, fijo, 15000, peajes_reales=3000).status_code == 400


class TestDespacho:
    def test_precio_manual_exige_el_modulo_tarifas(self, api, empresa, despachador):
        viaje = ViajeFactory(empresa=empresa)
        ruta = reverse("viaje-precio-manual", args=[viaje.pk])
        cuerpo = {"monto": 25000, "motivo": "Acordado por teléfono"}
        assert api.post(ruta, cuerpo, format="json").status_code == 403
        despachador.modulos = [Modulo.RESERVAS, Modulo.TARIFAS]
        despachador.save(update_fields=["modulos"])
        datos = api.post(ruta, cuerpo, format="json").data["cotizacion"]
        assert (datos["estado"], datos["origen"], datos["total_calculado"]) == ("FIJA", "MANUAL", 25000)
        viaje.refresh_from_db()
        assert viaje.tarifa == 25000
        assert Auditoria.objects.filter(entidad_id=viaje.pk, accion="PRECIO_MANUAL").exists()

    def test_precio_manual_sobre_uno_fijo_queda_como_correccion(self, panel, administrador, empresa):
        publicar(administrador)
        viaje = ViajeFactory(empresa=empresa)
        cotizacion.cotizar(viaje, fijar=True)
        panel.force_authenticate(administrador)
        datos = panel.post(
            reverse("viaje-precio-manual", args=[viaje.pk]), {"monto": 10000, "motivo": "Cliente frecuente"}
        ).data["cotizacion"]
        assert (datos["total_calculado"], datos["cobro_esperado"]) == (12000, 10000)
        assert datos["lineas"][-1]["concepto"] == "Corrección: Cliente frecuente"

    def test_precio_manual_de_un_viaje_terminado_no_se_cambia(self, panel, administrador, empresa):
        viaje = ViajeFactory(empresa=empresa, estado=E.FINALIZADO)
        panel.force_authenticate(administrador)
        respuesta = panel.post(reverse("viaje-precio-manual", args=[viaje.pk]), {"monto": 1, "motivo": "x"})
        assert respuesta.status_code == 400

    def test_contingencia_con_tarifa_queda_como_precio_manual(self, administrador, empresa):
        publicar(administrador)
        viaje = ViajeFactory(empresa=empresa, estado=E.FINALIZADO)
        cotizacion.en_contingencia(viaje, 17000)
        assert (viaje.cotizacion.origen, viaje.cotizacion.total_calculado) == (OrigenPrecio.MANUAL, 17000)

    def test_cierre_forzado_registra_la_diferencia(self, chofer, fijo, despachador):  # noqa: F811
        servicios.cerrar_forzado(
            fijo, motivo="Sin señal al terminar", metodo="EFECTIVO", monto=10000, usuario=despachador
        )
        linea = LineaCobro.objects.get(tipo=TipoLinea.AJUSTE)
        assert (linea.monto, linea.aplicado_por, linea.concepto) == (
            -2000,
            "DESPACHO",
            "Cierre forzado: Sin señal al terminar",
        )

    def test_otra_empresa_no_ve_el_precio(self, panel, empresa, otra_empresa):  # RN-13
        viaje = ViajeFactory(empresa=empresa)
        panel.force_authenticate(UsuarioFactory(empresa=otra_empresa, rol="ADMINISTRADOR"))
        assert panel.get(reverse("viaje-cotizacion", args=[viaje.pk])).status_code == 404
        assert panel.get(reverse("ajustes-pendientes")).data == []
