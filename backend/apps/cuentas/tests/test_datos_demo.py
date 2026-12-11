import pytest
from django.core.management import CommandError, call_command

from apps.cuentas.models import ConfiguracionEmpresa, Empresa, Rol, Usuario


@pytest.mark.django_db
class TestDatosDemo:
    def test_carga_empresas_y_usuarios_por_rol(self, settings):
        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        assert set(Empresa.objects.values_list("slug", flat=True)) == {"transportes-andes", "taxi-pacifico"}
        assert ConfiguracionEmpresa.objects.count() == 2
        for empresa in Empresa.objects.all():
            roles = list(Usuario.objects.filter(empresa=empresa).values_list("rol", flat=True))
            assert roles.count(Rol.ADMINISTRADOR) == 1
            assert roles.count(Rol.DESPACHADOR) == 1
            assert roles.count(Rol.CONDUCTOR) == 5
        assert all(email.endswith(".example") for email in Usuario.objects.values_list("email", flat=True))
        assert Usuario.objects.get(email="admin@transportes-andes.example").check_password("clave-demo-123")

    def test_es_idempotente(self, settings):
        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        nombres = list(Usuario.objects.order_by("email").values_list("nombre", flat=True))
        call_command("datos_demo", password="clave-demo-123")
        # HU-34 / HU-35: 3 convenios con cuenta (aprobado, en revisión y rechazado) + 1 pasajero en
        # Transportes Andes (con módulo de cuentas, DC-51), más 7 usuarios internos por cada empresa (14).
        assert Usuario.objects.count() == 18
        assert list(Usuario.objects.order_by("email").values_list("nombre", flat=True)) == nombres

    def test_crea_pasajero_demo_solo_con_modulo_y_sin_duplicar(self, settings):
        from apps.reservas.cuentas_pasajero import debe_aceptar_privacidad, reservas_de
        from apps.reservas.models import CuentaPasajero

        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        pasajero_andes = Usuario.objects.get(email="pasajero@transportes-andes.example")
        assert pasajero_andes.rol == Rol.PASAJERO
        assert pasajero_andes.activo is True
        assert pasajero_andes.check_password("clave-demo-123")
        assert not debe_aceptar_privacidad(pasajero_andes)
        cuenta = CuentaPasajero.objects.get(usuario=pasajero_andes)
        assert cuenta.confirmada_en is not None
        assert reservas_de(cuenta).count() == 2
        assert not Usuario.objects.filter(email="pasajero@taxi-pacifico.example").exists()

        # Idempotente: repetir con otra clave no toca el pasajero ni duplica sus viajes.
        call_command("datos_demo", password="otra-clave-456")
        assert pasajero_andes.check_password("clave-demo-123")
        assert reservas_de(cuenta).count() == 2

    def test_base_anterior_a_hu34_recibe_la_cuenta_del_convenio(self, settings):
        """Una base con viajes y el convenio demo sin cuenta: se le asigna una, sin duplicar el convenio."""
        from apps.convenios.models import Convenio, EstadoConvenio

        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        cuenta = Usuario.objects.get(email="convenio@transportes-andes.example")
        convenio = Convenio.objects.get(usuario=cuenta)
        Convenio.objects.filter(pk=convenio.pk).update(usuario=None)
        cuenta.delete()
        antes = Convenio.objects.count()
        call_command("datos_demo", password="clave-demo-123")
        convenio.refresh_from_db()
        assert Convenio.objects.count() == antes
        assert (convenio.usuario.email, convenio.estado) == (
            "convenio@transportes-andes.example",
            EstadoConvenio.APROBADO,
        )
        assert convenio.usuario.check_password("clave-demo-123")
        call_command("datos_demo", password="otra-clave-456")
        assert Convenio.objects.count() == antes
        # Una cuenta que ya existe no cambia de clave.
        encargada = Usuario.objects.get(email="convenio@transportes-andes.example")
        assert encargada.check_password("clave-demo-123")

    def test_sin_modulo_el_convenio_demo_pide_con_clave(self, settings, capsys):
        """CC-23: el convenio demo de la empresa sin módulo no tiene cuenta y su clave es la de los datos
        demo, guardada solo como hash; la salida del comando no la muestra."""
        from apps.convenios.models import Convenio
        from apps.convenios.servicios import admite_clave, clave_correcta

        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        convenio = Convenio.objects.get(empresa__slug="taxi-pacifico")
        assert convenio.usuario is None
        assert convenio.contacto_correo == "convenio@taxi-pacifico.example"
        assert admite_clave(convenio)
        assert clave_correcta(convenio, "clave-demo-123")
        assert "clave-demo-123" not in convenio.clave_hash
        assert not Usuario.objects.filter(email="convenio@taxi-pacifico.example").exists()
        salida = capsys.readouterr().out
        assert "convenio@taxi-pacifico.example (clave del convenio = DATOS_DEMO_PASSWORD)" in salida
        assert "clave-demo-123" not in salida
        # Idempotente: una clave que ya existe (p. ej. regenerada por el administrador) no cambia.
        version = convenio.clave_version
        call_command("datos_demo", password="otra-clave-456")
        convenio.refresh_from_db()
        assert convenio.clave_version == version
        assert clave_correcta(convenio, "clave-demo-123")
        assert Convenio.objects.filter(empresa__slug="taxi-pacifico").count() == 1

    def test_base_anterior_quita_la_cuenta_del_convenio_sin_modulo(self, settings):
        """Una base cargada antes trae el convenio de Taxi Pacífico con cuenta: queda sin cuenta, con clave, y
        la cuenta queda inactiva (no se borra)."""
        from apps.convenios.models import Convenio
        from apps.convenios.servicios import clave_correcta

        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        convenio = Convenio.objects.get(empresa__slug="taxi-pacifico")
        cuenta = Usuario.objects.create_user(
            "convenio@taxi-pacifico.example",
            "clave-demo-123",
            empresa=convenio.empresa,
            nombre="Encargada Demo 2",
            rol=Rol.CONVENIO,
        )
        Convenio.objects.filter(pk=convenio.pk).update(
            usuario=cuenta, contacto_correo=None, clave_hash=None, clave_version=0, clave_generada_en=None
        )
        call_command("datos_demo", password="clave-demo-123")
        convenio.refresh_from_db()
        cuenta.refresh_from_db()
        assert convenio.usuario is None
        assert convenio.contacto_correo == "convenio@taxi-pacifico.example"
        assert clave_correcta(convenio, "clave-demo-123")
        assert cuenta.activo is False
        assert Convenio.objects.filter(empresa__slug="taxi-pacifico").count() == 1

    def test_carga_flota_y_viajes_en_todos_los_estados(self, settings):
        from datetime import timedelta

        from django.utils import timezone

        from apps.aeropuerto.models import Vuelo
        from apps.auditoria.models import Auditoria
        from apps.flota.models import Conductor, Vehiculo
        from apps.reservas.models import EstadoViaje, HistorialEstado, Sentido, Viaje

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        assert Vehiculo.objects.count() == 12
        assert Conductor.objects.count() == 10
        total_viajes = Viaje.objects.count()
        # 30 viajes base (15 por empresa) + parrilla dinámica de 3 días (sin duplicar códigos de hoy).
        assert total_viajes >= 30 + 30
        assert set(Viaje.objects.values_list("estado", flat=True)) == set(EstadoViaje.values)
        assert not Vuelo.objects.exclude(viaje__sentido=Sentido.DESDE_AEROPUERTO).exists()
        assert all(v.historial.exists() for v in Viaje.objects.all())
        assert HistorialEstado.objects.filter(estado_anterior__isnull=True).count() == total_viajes
        assert Auditoria.objects.filter(accion="CANCELACION").count() >= 2

        hoy = timezone.localdate()
        for empresa in Empresa.objects.all():
            for offset in range(3):
                assert (
                    Vuelo.objects.filter(viaje__empresa=empresa, fecha=hoy + timedelta(days=offset)).count()
                    >= 6
                )

        call_command("datos_demo", password="clave-demo-123")
        assert Viaje.objects.count() == total_viajes

    def test_precarga_viajes_convenio_pagos_turnos_y_reportes_idempotente(self, settings):
        from datetime import timedelta

        from django.utils import timezone

        from apps.auditoria.models import Auditoria
        from apps.convenios.models import Convenio, EstadoConvenio
        from apps.flota import turnos
        from apps.flota.models import CierreCaja, Turno
        from apps.reservas import reportes
        from apps.reservas.models import Canal, EstadoViaje, MetodoPago, PagoViaje, Viaje

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")

        hoy = timezone.localdate()
        inicio_mes = hoy.replace(day=1)
        for empresa in Empresa.objects.all():
            convenio = Convenio.objects.get(empresa=empresa, estado=EstadoConvenio.APROBADO)
            solicitados_conv = Viaje.objects.filter(
                empresa=empresa,
                convenio=convenio,
                canal=Canal.CONVENIO,
                estado=EstadoViaje.SOLICITADO,
                tarifa__isnull=False,
                recogida_en__date__gte=hoy,
                recogida_en__lte=timezone.now() + timedelta(hours=25),
            )
            assert solicitados_conv.count() >= 2

            finalizados_conv_mes = Viaje.objects.filter(
                empresa=empresa,
                convenio=convenio,
                canal=Canal.CONVENIO,
                estado=EstadoViaje.FINALIZADO,
                pago__metodo=MetodoPago.CONVENIO,
                pago__registrado_en__date__gte=inicio_mes,
            )
            assert finalizados_conv_mes.count() >= 4
            assert (
                finalizados_conv_mes.filter(
                    pago__registrado_en__date=hoy,
                ).count()
                >= 2
            )
            for v in finalizados_conv_mes:
                estados_hist = list(v.historial.order_by("id").values_list("estado_nuevo", flat=True))
                assert estados_hist[0] == EstadoViaje.SOLICITADO
                assert estados_hist[-1] == EstadoViaje.FINALIZADO
                assert len(estados_hist) == 7

            finalizados = Viaje.objects.filter(
                empresa=empresa, estado=EstadoViaje.FINALIZADO, pago__isnull=False
            )
            assert finalizados.count() >= 10
            assert set(finalizados.values_list("pago__metodo", flat=True)) == set(MetodoPago.values)
            assert set(
                finalizados.filter(pago__registrado_en__date=hoy).values_list("pago__metodo", flat=True)
            ) == set(MetodoPago.values)
            assert finalizados.values("conductor_id").distinct().count() >= 3

            pendientes = list(turnos.por_cerrar(empresa.id))
            assert any(t.efectivo > 0 and t.viajes_finalizados >= 1 for t in pendientes)

            filas_liq, tot_liq = reportes.liquidacion(empresa.id, {"desde": hoy, "hasta": hoy})
            assert len(filas_liq) >= 2
            assert tot_liq["total"] > 0

            filas_fac, tot_fac = reportes.facturacion(empresa.id, {"desde": hoy, "hasta": hoy})
            assert len(filas_fac) >= 1
            assert tot_fac["convenio"] > 0

        from apps.aeropuerto.models import FilaAeropuerto
        from apps.flota.models import Conductor, EstadoConductor, PosicionGps
        from apps.reservas.models import OrigenCancelacion
        from apps.tarifas.models import EstadoVersion, PrecioFijo, Zona

        andes = Empresa.objects.get(slug="transportes-andes")
        vigente = andes.versiones_tarifa.get(estado=EstadoVersion.VIGENTE)
        assert Zona.objects.filter(version=vigente, nombre="Oriente").exists()
        centro_sur = Zona.objects.get(version=vigente, nombre="Centro / Sur")
        assert set(centro_sur.comunas.values_list("codigo", flat=True)) == {
            "13101",
            "13130",
            "13110",
            "13119",
        }
        assert PrecioFijo.objects.filter(version=vigente, destino_zona=centro_sur, precio=18000).exists()
        assert Convenio.objects.filter(empresa=andes, estado=EstadoConvenio.EN_REVISION).exists()
        assert Convenio.objects.filter(empresa=andes, estado=EstadoConvenio.RECHAZADO).exists()
        assert Viaje.objects.filter(
            empresa=andes, canal=Canal.CONTINGENCIA, folio_contingencia="MAN-001"
        ).exists()
        assert Viaje.objects.filter(
            empresa=andes, canal=Canal.CONTINGENCIA, folio_contingencia="MAN-002"
        ).exists()
        assert Viaje.objects.filter(
            empresa=andes, estado=EstadoViaje.CANCELADO, origen_cancelacion=OrigenCancelacion.PASAJERO
        ).exists()
        assert Viaje.objects.filter(
            empresa=andes, estado=EstadoViaje.CANCELADO, origen_cancelacion=OrigenCancelacion.DESPACHADOR
        ).exists()
        assert (
            CierreCaja.objects.filter(turno__conductor__usuario__empresa=andes).exclude(diferencia=0).exists()
        )
        assert (
            Conductor.objects.filter(usuario__empresa=andes, estado=EstadoConductor.DISPONIBLE).count() == 3
        )
        assert Conductor.objects.filter(usuario__empresa=andes, estado=EstadoConductor.EN_VIAJE).count() == 1
        assert (
            Conductor.objects.filter(usuario__empresa=andes, estado=EstadoConductor.NO_DISPONIBLE).count()
            == 1
        )
        assert FilaAeropuerto.objects.filter(geocerca__empresa=andes, salida_en__isnull=True).count() == 1
        assert PosicionGps.objects.filter(conductor__usuario__empresa=andes).count() >= 4

        from apps.aeropuerto.models import AlertaVuelo, Vuelo

        auditoria_antes = Auditoria.objects.count()
        conteos = (
            Viaje.objects.count(),
            PagoViaje.objects.count(),
            Turno.objects.count(),
            CierreCaja.objects.count(),
            Vuelo.objects.count(),
            AlertaVuelo.objects.count(),
        )
        call_command("datos_demo", password="clave-demo-123")
        assert (
            Viaje.objects.count(),
            PagoViaje.objects.count(),
            Turno.objects.count(),
            CierreCaja.objects.count(),
            Vuelo.objects.count(),
            AlertaVuelo.objects.count(),
        ) == conteos
        assert Auditoria.objects.count() >= auditoria_antes

    def test_reinicia_operacion_del_dia_anterior_sin_tocar_estructura_ni_otras_empresas(
        self, settings, monkeypatch
    ):
        from datetime import timedelta

        from django.contrib.gis.geos import Point
        from django.utils import timezone

        from apps.aeropuerto.models import AlertaVuelo, FilaAeropuerto, Geocerca, Vuelo
        from apps.auditoria.models import Auditoria
        from apps.chat.models import Conversacion
        from apps.chat.models import Mensaje as MensajeChat
        from apps.convenios.models import Convenio
        from apps.cuentas.management.commands.datos_demo import SLUGS_DEMO
        from apps.flota.models import CierreCaja, Conductor, PosicionGps, Turno, Vehiculo
        from apps.reservas import demo as demo_reservas
        from apps.reservas.cuentas_pasajero import reservas_de
        from apps.reservas.models import (
            Canal,
            CotizacionViaje,
            CuentaPasajero,
            EstadoViaje,
            LineaCobro,
            MensajeWhatsapp,
            PagoViaje,
            Pasajero,
            Sentido,
            Viaje,
        )
        from apps.tarifas.models import VersionTarifa

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        call_command("cargar_comunas")

        ahora_real = timezone.now()
        ayer = ahora_real - timedelta(days=1)
        monkeypatch.setattr(timezone, "now", lambda: ayer)
        call_command("datos_demo", password="clave-demo-123")

        # Empresa externa no demo: sus registros transaccionales no deben tocarse.
        ajena = Empresa.objects.create(slug="flota-ajena", rut="76000099-K", razon_social="Flota Ajena SpA")
        pax_ajeno = Pasajero.objects.create(empresa=ajena, nombre="Pasajero Ajeno", telefono="+56988887777")
        viaje_ajeno = Viaje.objects.create(
            empresa=ajena,
            pasajero=pax_ajeno,
            canal=Canal.TELEFONO,
            sentido=Sentido.URBANO,
            origen_dir="Plaza de Armas, Santiago",
            origen_geo=Point(-70.6506, -33.4372, srid=4326),
            destino_dir="Av. Providencia 1234, Providencia",
            destino_geo=Point(-70.6140, -33.4255, srid=4326),
            recogida_en=ayer,
            estado=EstadoViaje.SOLICITADO,
        )

        viajes_ayer = list(Viaje.objects.filter(empresa__slug__in=SLUGS_DEMO).values_list("id", flat=True))
        alertas_ayer = list(
            AlertaVuelo.objects.filter(empresa__slug__in=SLUGS_DEMO).values_list("id", flat=True)
        )
        turnos_ayer = list(
            Turno.objects.filter(conductor__usuario__empresa__slug__in=SLUGS_DEMO).values_list(
                "id", flat=True
            )
        )
        auditoria_ayer = list(Auditoria.objects.values_list("id", flat=True))
        assert viajes_ayer and alertas_ayer and turnos_ayer

        estructura_antes = (
            list(Empresa.objects.filter(slug__in=SLUGS_DEMO).order_by("id").values_list("id", flat=True)),
            list(
                ConfiguracionEmpresa.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("pk")
                .values_list("pk", flat=True)
            ),
            list(
                Usuario.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Conductor.objects.filter(usuario__empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Vehiculo.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Geocerca.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                VersionTarifa.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Convenio.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                CuentaPasajero.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
        )

        # Día actual (hoy): datos_demo limpia lo operativo de ayer y regenera el escenario de hoy.
        monkeypatch.setattr(timezone, "now", lambda: ahora_real)
        hoy = timezone.localdate()
        ayer_fecha = timezone.localtime(ayer).date()
        call_command("datos_demo", password="clave-demo-123")

        assert not Viaje.objects.filter(pk__in=viajes_ayer).exists()
        assert not AlertaVuelo.objects.filter(pk__in=alertas_ayer).exists()
        assert not Turno.objects.filter(pk__in=turnos_ayer).exists()
        assert not Vuelo.objects.filter(viaje__empresa__slug__in=SLUGS_DEMO, fecha=ayer_fecha).exists()
        assert not Viaje.objects.filter(
            empresa__slug__in=SLUGS_DEMO,
            estado=EstadoViaje.PENDIENTE_CONFIRMACION,
            recogida_en__lt=ahora_real,
        ).exists()
        assert not Turno.objects.filter(
            conductor__usuario__empresa__slug__in=SLUGS_DEMO,
            hora_termino__isnull=True,
            hora_inicio__date__lt=hoy,
        ).exists()
        assert set(
            AlertaVuelo.objects.filter(empresa__slug__in=SLUGS_DEMO).values_list(
                "viaje__vuelo__fecha", flat=True
            )
        ) == {hoy}
        assert Viaje.objects.filter(pk=viaje_ajeno.pk).exists()
        assert Auditoria.objects.filter(pk__in=auditoria_ayer).count() == len(auditoria_ayer)

        estructura_despues = (
            list(Empresa.objects.filter(slug__in=SLUGS_DEMO).order_by("id").values_list("id", flat=True)),
            list(
                ConfiguracionEmpresa.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("pk")
                .values_list("pk", flat=True)
            ),
            list(
                Usuario.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Conductor.objects.filter(usuario__empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Vehiculo.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Geocerca.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                VersionTarifa.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                Convenio.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
            list(
                CuentaPasajero.objects.filter(empresa__slug__in=SLUGS_DEMO)
                .order_by("id")
                .values_list("id", flat=True)
            ),
        )
        assert estructura_despues == estructura_antes

        # Si iniciar-carlos.bat invoca asegurar_pasajero / pasajero_demo_local tras datos_demo, no duplica.
        andes = Empresa.objects.get(slug="transportes-andes")
        cuenta_pax = demo_reservas.asegurar_pasajero(andes, 0, "clave-demo-123")
        assert cuenta_pax is not None
        assert reservas_de(cuenta_pax).count() == 2

        # Dos ejecuciones seguidas en el mismo día mantienen exactamente los mismos conteos esperados.
        def snapshot_conteos():
            return {
                "viajes": Viaje.objects.filter(empresa__slug__in=SLUGS_DEMO).count(),
                "vuelos": Vuelo.objects.filter(viaje__empresa__slug__in=SLUGS_DEMO).count(),
                "alertas": AlertaVuelo.objects.filter(empresa__slug__in=SLUGS_DEMO).count(),
                "cotizaciones": CotizacionViaje.objects.filter(viaje__empresa__slug__in=SLUGS_DEMO).count(),
                "lineas": LineaCobro.objects.filter(cotizacion__viaje__empresa__slug__in=SLUGS_DEMO).count(),
                "pagos": PagoViaje.objects.filter(viaje__empresa__slug__in=SLUGS_DEMO).count(),
                "turnos": Turno.objects.filter(conductor__usuario__empresa__slug__in=SLUGS_DEMO).count(),
                "cierres": CierreCaja.objects.filter(
                    turno__conductor__usuario__empresa__slug__in=SLUGS_DEMO
                ).count(),
                "conversaciones": Conversacion.objects.filter(empresa__slug__in=SLUGS_DEMO).count(),
                "mensajes_chat": MensajeChat.objects.filter(
                    conversacion__empresa__slug__in=SLUGS_DEMO
                ).count(),
                "mensajes_wa": MensajeWhatsapp.objects.filter(pasajero__empresa__slug__in=SLUGS_DEMO).count(),
                "fila": FilaAeropuerto.objects.filter(geocerca__empresa__slug__in=SLUGS_DEMO).count(),
                "gps": PosicionGps.objects.filter(conductor__usuario__empresa__slug__in=SLUGS_DEMO).count(),
            }

        conteos_hoy_1 = snapshot_conteos()
        call_command("datos_demo", password="clave-demo-123")
        conteos_hoy_2 = snapshot_conteos()
        assert conteos_hoy_2 == conteos_hoy_1

    def test_convenios_demo_resueltos_incluyen_auditoria_inicial_idempotente(self, settings):
        from apps.auditoria.models import Auditoria, Entidad
        from apps.convenios import servicios as servicios_convenios
        from apps.convenios.models import Convenio, EstadoConvenio

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")

        andes = Empresa.objects.get(slug="transportes-andes")
        admin = Usuario.objects.get(email="admin@transportes-andes.example")
        aprobado = Convenio.objects.get(empresa=andes, cliente_nombre="Minera Demo 1 S.A.")
        rechazado = Convenio.objects.get(empresa=andes, cliente_nombre="Minera Norte Ltda.")
        en_revision = Convenio.objects.get(empresa=andes, cliente_nombre="Hotel Cordillera SpA")

        assert aprobado.estado == EstadoConvenio.APROBADO
        assert rechazado.estado == EstadoConvenio.RECHAZADO
        assert en_revision.estado == EstadoConvenio.EN_REVISION

        reg_aprobado = Auditoria.objects.get(entidad=Entidad.CONVENIO, entidad_id=aprobado.pk)
        assert (
            reg_aprobado.empresa_id,
            reg_aprobado.usuario_id,
            reg_aprobado.accion,
            reg_aprobado.motivo,
            reg_aprobado.datos_previos,
        ) == (andes.pk, admin.pk, "APROBACION", None, {"estado": "EN_REVISION"})

        reg_rechazado = Auditoria.objects.get(entidad=Entidad.CONVENIO, entidad_id=rechazado.pk)
        assert (
            reg_rechazado.empresa_id,
            reg_rechazado.usuario_id,
            reg_rechazado.accion,
            reg_rechazado.motivo,
            reg_rechazado.datos_previos,
        ) == (
            andes.pk,
            admin.pk,
            "RECHAZO",
            "RUT no corresponde a persona jurídica vigente",
            {"estado": "EN_REVISION"},
        )

        # Hotel Cordillera SpA queda sin auditoría previa para su aprobación en vivo.
        assert not Auditoria.objects.filter(entidad=Entidad.CONVENIO, entidad_id=en_revision.pk).exists()

        # Segunda ejecución seguida: no duplica filas en AUDITORIA.
        call_command("datos_demo", password="clave-demo-123")
        assert list(
            Auditoria.objects.filter(entidad=Entidad.CONVENIO, entidad_id=aprobado.pk).values_list(
                "id", flat=True
            )
        ) == [reg_aprobado.pk]
        assert list(
            Auditoria.objects.filter(entidad=Entidad.CONVENIO, entidad_id=rechazado.pk).values_list(
                "id", flat=True
            )
        ) == [reg_rechazado.pk]
        assert not Auditoria.objects.filter(entidad=Entidad.CONVENIO, entidad_id=en_revision.pk).exists()

        # Al aprobar Hotel Cordillera SpA en vivo se registra su evento de auditoría en tiempo real.
        servicios_convenios.aprobar(en_revision, usuario=admin)
        reg_en_vivo = Auditoria.objects.get(entidad=Entidad.CONVENIO, entidad_id=en_revision.pk)
        assert (reg_en_vivo.usuario_id, reg_en_vivo.accion, reg_en_vivo.datos_previos) == (
            admin.pk,
            "APROBACION",
            {"estado": "EN_REVISION"},
        )

    def test_convenios_demo_en_revision_y_rechazado_tienen_cuenta_propia_idempotente(self, settings, client):
        """HU-34 / CC-16 (CU-06 y CU-06 A1): Hotel Cordillera SpA y Minera Norte Ltda. tienen su propio
        Usuario con rol CONVENIO y contraseña demo para demostrar el ingreso y estado en Mi convenio."""
        from rest_framework.test import APIClient

        from apps.convenios.models import Convenio, EstadoConvenio

        settings.DEBUG = True
        settings.FLIGHTAWARE_API_KEY = ""
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")

        andes = Empresa.objects.get(slug="transportes-andes")
        en_revision = Convenio.objects.select_related("usuario").get(
            empresa=andes, cliente_nombre="Hotel Cordillera SpA"
        )
        rechazado = Convenio.objects.select_related("usuario").get(
            empresa=andes, cliente_nombre="Minera Norte Ltda."
        )

        assert en_revision.estado == EstadoConvenio.EN_REVISION
        assert en_revision.usuario is not None
        assert (
            en_revision.usuario.email,
            en_revision.usuario.rol,
            en_revision.usuario.empresa_id,
            en_revision.usuario.activo,
        ) == ("reservas@hotelcordillera.example", Rol.CONVENIO, andes.pk, True)
        assert en_revision.usuario.check_password("clave-demo-123")
        assert "reservas@hotelcordillera.example" in en_revision.correos_autorizados

        assert rechazado.estado == EstadoConvenio.RECHAZADO
        assert rechazado.usuario is not None
        assert (
            rechazado.usuario.email,
            rechazado.usuario.rol,
            rechazado.usuario.empresa_id,
            rechazado.usuario.activo,
        ) == ("contacto@mineranorte.example", Rol.CONVENIO, andes.pk, True)
        assert rechazado.usuario.check_password("clave-demo-123")

        # CU-06 A1: la cuenta rechazada puede autenticarse y consultar qué estado y motivo ve en Mi convenio.
        api = APIClient()
        api.force_authenticate(user=rechazado.usuario)
        resp = api.get("/api/mi-convenio/")
        assert resp.status_code == 200
        assert resp.data["estado"] == EstadoConvenio.RECHAZADO
        assert resp.data["motivo_rechazo"] == "RUT no corresponde a persona jurídica vigente"

        # Simula una base previa donde ambos convenios no tenían usuario y Hotel Cordillera estaba aprobado:
        # datos_demo los repara y restaura de forma idempotente sin duplicar convenios ni usuarios.
        uid_hotel, uid_minera = en_revision.usuario_id, rechazado.usuario_id
        Convenio.objects.filter(pk=en_revision.pk).update(usuario=None, estado=EstadoConvenio.APROBADO)
        Convenio.objects.filter(pk=rechazado.pk).update(usuario=None)
        Usuario.objects.filter(pk__in=[uid_hotel, uid_minera]).update(activo=False)

        call_command("datos_demo", password="clave-demo-123")
        assert Convenio.objects.filter(empresa=andes).count() == 3
        en_revision.refresh_from_db()
        rechazado.refresh_from_db()
        assert (en_revision.usuario_id, en_revision.estado) == (uid_hotel, EstadoConvenio.EN_REVISION)
        assert en_revision.usuario.activo is True
        assert (rechazado.usuario_id, rechazado.estado) == (uid_minera, EstadoConvenio.RECHAZADO)
        assert rechazado.usuario.activo is True

    def test_no_corre_sin_debug(self, settings):
        settings.DEBUG = False
        with pytest.raises(CommandError, match="DEBUG"):
            call_command("datos_demo", password="clave-demo-123")

    def test_exige_contrasena(self, settings, monkeypatch):
        settings.DEBUG = True
        with pytest.raises(CommandError, match="contraseña"):
            call_command("datos_demo", password=None)


def _usuarios() -> list[tuple]:
    """Todo lo que identifica a cada usuario, para comprobar que datos_demo no los cambió."""
    return list(
        Usuario.objects.order_by("id").values_list(
            "id", "email", "nombre", "rol", "activo", "password", "empresa_id"
        )
    )


@pytest.mark.django_db
class TestVariosDespachadores:
    """datos_demo con más de un despachador en la misma empresa (el producto lo permite)."""

    def test_vuelve_a_cargar_con_un_segundo_despachador(self, settings):
        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        andes = Empresa.objects.get(slug="transportes-andes")
        Usuario.objects.create_user(
            "despacho2@transportes-andes.example",
            "otra-clave-456",
            empresa=andes,
            nombre="Segunda Despachadora",
            rol=Rol.DESPACHADOR,
        )
        antes = _usuarios()
        call_command("datos_demo", password="clave-demo-123")  # antes: MultipleObjectsReturned
        assert _usuarios() == antes  # no borra ni modifica usuarios

    def test_carga_desde_cero_con_un_despachador_mas_antiguo(self, settings):
        """Los viajes demo los firma despacho@<empresa>.example aunque haya otro despachador creado antes."""
        from apps.comun.validadores import digito_verificador
        from apps.cuentas.management.commands.datos_demo import EMPRESAS
        from apps.reservas.models import Actor, HistorialEstado

        settings.DEBUG = True
        datos = EMPRESAS[0]
        andes = Empresa.objects.create(
            slug=datos["slug"],
            rut=f"{datos['cuerpo_rut']}-{digito_verificador(datos['cuerpo_rut'])}",
            razon_social=datos["razon_social"],
            plan=datos["plan"],
        )
        antiguo = Usuario.objects.create_user(
            "turno.noche@transportes-andes.example",
            "otra-clave-456",
            empresa=andes,
            nombre="Despachador Antiguo",
            rol=Rol.DESPACHADOR,
        )
        call_command("datos_demo", password="clave-demo-123")
        despachadores = HistorialEstado.objects.filter(
            viaje__empresa=andes, actor=Actor.DESPACHADOR
        ).values_list("usuario__email", flat=True)
        assert set(despachadores) == {"despacho@transportes-andes.example"}
        antiguo.refresh_from_db()
        assert (antiguo.nombre, antiguo.activo) == ("Despachador Antiguo", True)
        assert antiguo.check_password("otra-clave-456")

    def test_carga_zona_oriente_y_cotizaciones_coherentes_en_transportes_andes(self, settings):
        from apps.flota.models import CierreCaja
        from apps.reservas.models import CotizacionViaje, EstadoViaje, PagoViaje, Viaje
        from apps.tarifas.demo import ORIENTE
        from apps.tarifas.models import EstadoVersion, PrecioFijo, Zona

        settings.DEBUG = True
        call_command("cargar_comunas")
        call_command("datos_demo", password="clave-demo-123")
        andes = Empresa.objects.get(slug="transportes-andes")

        vigente = andes.versiones_tarifa.get(estado=EstadoVersion.VIGENTE)
        oriente = Zona.objects.get(version=vigente, nombre="Oriente")
        assert set(oriente.comunas.values_list("codigo", flat=True)) == set(ORIENTE)
        assert len(ORIENTE) == 6
        assert PrecioFijo.objects.filter(
            version=vigente, origen_zona__nombre="Aeropuerto", destino_zona=oriente, precio=22000
        ).exists()

        viajes_andes = Viaje.objects.filter(empresa=andes)
        assert viajes_andes.exists()
        assert not viajes_andes.filter(cotizacion__isnull=True).exists()
        assert not CotizacionViaje.objects.filter(viaje__empresa=andes, por_calcular__isnull=False).exists()
        for cotizacion in CotizacionViaje.objects.filter(viaje__empresa=andes):
            assert cotizacion.lineas.exists()

        for viaje in viajes_andes.filter(estado=EstadoViaje.FINALIZADO).select_related("cotizacion", "pago"):
            assert viaje.tarifa == viaje.cotizacion.total_calculado
            assert viaje.pago.monto == viaje.cotizacion.total_calculado

        # Idempotencia y protección de PagoViaje en CierreCaja al asegurar cotizaciones
        from apps.reservas.demo import asegurar_cotizaciones_demo

        cierre = CierreCaja.objects.filter(turno__conductor__usuario__empresa=andes).first()
        assert cierre is not None
        pago_cerrado = PagoViaje.objects.filter(viaje__turno=cierre.turno).first()
        assert pago_cerrado is not None
        PagoViaje.objects.filter(pk=pago_cerrado.pk).update(monto=12345)
        CotizacionViaje.objects.filter(viaje=pago_cerrado.viaje).delete()

        asegurar_cotizaciones_demo(andes)
        pago_cerrado.refresh_from_db()
        assert pago_cerrado.monto == 12345


@pytest.mark.django_db
class TestDespachadorDemo:
    def _empresa(self):
        return Empresa.objects.create(slug="flota-prueba", rut="76000009-4", razon_social="Flota Prueba SpA")

    def _despachador(self, empresa, alias, *, activo=True):
        return Usuario.objects.create_user(
            f"{alias}@{empresa.slug}.example",
            "clave-123456",
            empresa=empresa,
            nombre=alias,
            rol=Rol.DESPACHADOR,
            activo=activo,
        )

    def test_prefiere_el_correo_demo(self):
        from apps.reservas.demo import despachador_demo

        empresa = self._empresa()
        self._despachador(empresa, "otro")
        demo = self._despachador(empresa, "despacho")
        assert despachador_demo(empresa) == demo

    def test_sin_correo_demo_el_activo_mas_antiguo(self):
        from apps.reservas.demo import despachador_demo

        empresa = self._empresa()
        self._despachador(empresa, "inactivo", activo=False)
        antiguo = self._despachador(empresa, "antiguo")
        self._despachador(empresa, "nuevo")
        assert despachador_demo(empresa) == antiguo

    def test_sin_despachador_activo_lo_dice(self):
        from apps.reservas.demo import despachador_demo

        empresa = self._empresa()
        self._despachador(empresa, "inactivo", activo=False)
        with pytest.raises(Usuario.DoesNotExist, match="flota-prueba"):
            despachador_demo(empresa)
