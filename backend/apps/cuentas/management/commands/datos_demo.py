"""Datos sintéticos para desarrollo: empresas ficticias, usuarios por rol, flota, pasajeros, un convenio y
viajes en todos los estados.

Al ejecutarse en cualquier día X, reinicia limpiamente los registros operativos/transaccionales previos de las
empresas demo (`transportes-andes` y `taxi-pacifico`) sin tocar `AUDITORIA` ni los datos estructurales, y
vuelve a sembrar el escenario vigente del día X. Solo corre con DEBUG activado.
Los correos usan el dominio reservado .example (RFC 2606) y los RUT son ficticios con dígito válido.

"""

import os

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q

from apps.aeropuerto.demo import asegurar_vuelos_demo_vigentes
from apps.aeropuerto.models import AlertaVuelo, FilaAeropuerto, Geocerca, Vuelo
from apps.aeropuerto.zonas import NOMBRE_ZONA_SCL, poligono_scl
from apps.chat import demo as demo_chat
from apps.chat.models import Conversacion, Participante
from apps.chat.models import Mensaje as MensajeChat
from apps.comun.validadores import digito_verificador
from apps.cuentas import demo_apariencia
from apps.cuentas.models import Empresa, Plan, Rol, Usuario
from apps.flota import demo as demo_flota
from apps.flota.models import CierreCaja, PosicionGps, Turno
from apps.reservas import demo as demo_reservas
from apps.reservas.models import (
    Asignacion,
    Calificacion,
    CotizacionViaje,
    HistorialEstado,
    LineaCobro,
    MensajeWhatsapp,
    PagoViaje,
    Viaje,
)
from apps.tarifas import demo as demo_tarifas

SEMILLA = 2026

EMPRESAS = [
    {
        "cuerpo_rut": "76000001",
        "razon_social": "Transportes Andes Demo SpA",
        "slug": "transportes-andes",
        "plan": Plan.AVANZADO,
        "modulo_cuentas": True,  # DC-51: con el módulo de cuentas (portal con cuenta)
    },
    {
        "cuerpo_rut": "76000002",
        "razon_social": "Taxi Turismo Pacífico Demo Ltda.",
        "slug": "taxi-pacifico",
        "plan": Plan.ESTANDAR,
        "modulo_cuentas": False,  # DC-51: sin el módulo (formularios públicos)
    },
]

USUARIOS_POR_EMPRESA = [(Rol.ADMINISTRADOR, "admin"), (Rol.DESPACHADOR, "despacho")] + [
    (Rol.CONDUCTOR, f"conductor{i}") for i in range(1, 6)
]


SLUGS_DEMO = tuple(datos["slug"] for datos in EMPRESAS)


def email_demo(slug: str, alias: str) -> str:
    return f"{alias}@{slug}.example"


def limpiar_operacion_demo(slugs: tuple[str, ...] = SLUGS_DEMO) -> None:
    """Elimina los registros transaccionales previos de las empresas demo en orden inverso de FK,
    conservando datos estructurales/configuración y sin tocar AUDITORIA (trigger de solo inserción)."""
    # 1. Alertas de vuelo
    AlertaVuelo.objects.filter(Q(empresa__slug__in=slugs) | Q(viaje__empresa__slug__in=slugs)).delete()
    # 2. Fila virtual del aeropuerto y posiciones GPS
    FilaAeropuerto.objects.filter(
        Q(geocerca__empresa__slug__in=slugs) | Q(conductor__usuario__empresa__slug__in=slugs)
    ).delete()
    PosicionGps.objects.filter(conductor__usuario__empresa__slug__in=slugs).delete()
    # 3. Desglose y cotizaciones de viajes
    LineaCobro.objects.filter(cotizacion__viaje__empresa__slug__in=slugs).delete()
    CotizacionViaje.objects.filter(viaje__empresa__slug__in=slugs).delete()
    # 4. Pagos, calificaciones e historial de mensajes WhatsApp
    PagoViaje.objects.filter(viaje__empresa__slug__in=slugs).delete()
    Calificacion.objects.filter(viaje__empresa__slug__in=slugs).delete()
    MensajeWhatsapp.objects.filter(
        Q(pasajero__empresa__slug__in=slugs) | Q(viaje__empresa__slug__in=slugs)
    ).delete()
    # 5. Mensajes, participantes y conversaciones del chat interno
    MensajeChat.objects.filter(conversacion__empresa__slug__in=slugs).delete()
    Participante.objects.filter(conversacion__empresa__slug__in=slugs).delete()
    Conversacion.objects.filter(empresa__slug__in=slugs).delete()
    # 6. Asignaciones e historial de estados
    Asignacion.objects.filter(viaje__empresa__slug__in=slugs).delete()
    HistorialEstado.objects.filter(viaje__empresa__slug__in=slugs).delete()
    # 7 y 8. Viajes y vuelos asociados
    Vuelo.objects.filter(viaje__empresa__slug__in=slugs).delete()
    Viaje.objects.filter(empresa__slug__in=slugs).delete()
    # 9. Cierres de caja y turnos
    CierreCaja.objects.filter(turno__conductor__usuario__empresa__slug__in=slugs).delete()
    Turno.objects.filter(conductor__usuario__empresa__slug__in=slugs).delete()


class Command(BaseCommand):
    help = "Carga datos sintéticos de desarrollo (empresas, usuarios, flota, convenio y viajes)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--password",
            default=os.environ.get("DATOS_DEMO_PASSWORD"),
            help="Contraseña de los usuarios y del convenio demo (por defecto, DATOS_DEMO_PASSWORD).",
        )

    def handle(self, *args, password, **opciones):
        if not settings.DEBUG:
            raise CommandError("datos_demo solo corre con DJANGO_DEBUG=true.")
        if not password:
            raise CommandError("Falta la contraseña: usa --password o define DATOS_DEMO_PASSWORD.")
        # Faker viene con las dependencias de desarrollo (factory-boy); no se instala en producción.
        from faker import Faker

        faker = Faker("es_CL")
        faker.seed_instance(SEMILLA)
        usuarios_creados = viajes_creados = 0
        with transaction.atomic():
            limpiar_operacion_demo()
            for numero, datos in enumerate(EMPRESAS):
                empresa, _ = Empresa.objects.get_or_create(
                    slug=datos["slug"],
                    defaults={
                        "rut": f"{datos['cuerpo_rut']}-{digito_verificador(datos['cuerpo_rut'])}",
                        "razon_social": datos["razon_social"],
                        "plan": datos["plan"],
                    },
                )
                if empresa.modulo_cuentas != datos["modulo_cuentas"]:
                    empresa.modulo_cuentas = datos["modulo_cuentas"]
                    empresa.save(update_fields=["modulo_cuentas"])
                Geocerca.objects.get_or_create(
                    empresa=empresa, nombre=NOMBRE_ZONA_SCL, defaults={"poligono": poligono_scl()}
                )
                # HU-66: números sintéticos de la central para los botones de emergencia del portal.
                configuracion = empresa.configuracion
                if not configuracion.telefono_central:
                    configuracion.telefono_central = f"+5622999{numero:04d}"
                    configuracion.whatsapp_central = f"+5699990{numero:04d}"
                    configuracion.save(update_fields=["telefono_central", "whatsapp_central"])
                conductores = []
                for rol, alias in USUARIOS_POR_EMPRESA:
                    nombre = faker.name()
                    email = email_demo(empresa.slug, alias)
                    usuario = Usuario.objects.filter(email=email).first()
                    if usuario is None:
                        usuario = Usuario.objects.create_user(
                            email, password, empresa=empresa, nombre=nombre, rol=rol
                        )
                        usuarios_creados += 1
                    if rol == Rol.CONDUCTOR:
                        conductores.append(usuario)
                perfiles = demo_flota.cargar(empresa, numero, conductores)
                demo_tarifas.cargar(empresa)  # CC-28: tarifa vigente y un borrador en Transportes Andes
                demo_tarifas.asegurar_zonas_demo(empresa)
                viajes_creados += demo_reservas.cargar(empresa, numero, perfiles, faker, password)
                viajes_creados += asegurar_vuelos_demo_vigentes(empresa)
                # También en una base cargada antes de HU-34, que ya tiene viajes y no pasa por cargar().
                demo_reservas.asegurar_convenio(empresa, numero, password)
                usuarios_creados += demo_reservas.asegurar_convenios_estado_demo(empresa, password)
                demo_reservas.asegurar_pasajero(empresa, numero, password)
                viajes_creados += demo_reservas.asegurar_viajes_convenio_demo(empresa, perfiles)
                viajes_creados += demo_reservas.asegurar_viajes_reportes_y_caja_demo(empresa, perfiles)
                viajes_creados += demo_reservas.asegurar_cancelaciones_y_contingencia_demo(empresa, perfiles)
                demo_reservas.asegurar_cotizaciones_demo(empresa)
                demo_flota.asegurar_consistencia_y_gps_demo(empresa, perfiles)
                demo_chat.cargar(empresa, conductores)
                demo_chat.historial_whatsapp(empresa)
                demo_apariencia.cargar(empresa)  # CC-27: paleta y logo sintético en Transportes Andes

        self.stdout.write(
            self.style.SUCCESS(
                f"Datos demo listos ({usuarios_creados} usuarios y {viajes_creados} viajes nuevos)."
            )
        )
        for datos in EMPRESAS:
            self.stdout.write(f"  {datos['razon_social']}  →  /solicitar/{datos['slug']}")
            for rol, alias in USUARIOS_POR_EMPRESA:
                self.stdout.write(f"    {rol:<14} {email_demo(datos['slug'], alias)}")
            acceso = "cuenta" if datos["modulo_cuentas"] else "clave del convenio = DATOS_DEMO_PASSWORD"
            self.stdout.write(f"    {'CONVENIO':<14} convenio@{datos['slug']}.example ({acceso})")
            if datos["slug"] == "transportes-andes":
                self.stdout.write(
                    f"    {'CONVENIO':<14} reservas@hotelcordillera.example (cuenta EN_REVISION)"
                )
                self.stdout.write(f"    {'CONVENIO':<14} contacto@mineranorte.example (cuenta RECHAZADO)")
            if datos["modulo_cuentas"]:
                self.stdout.write(f"    {Rol.PASAJERO:<14} pasajero@{datos['slug']}.example")
