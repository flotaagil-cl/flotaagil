"""Datos sintéticos de reservas para datos_demo: pasajeros, un convenio y 15 viajes por empresa en todos
los estados. Los cambios de estado pasan por la máquina de estados, así el historial es coherente."""

from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.utils import timezone

from apps.aeropuerto.demo import asegurar_vuelos_demo_vigentes
from apps.comun.validadores import digito_verificador
from apps.convenios.models import Convenio, EstadoConvenio
from apps.convenios.servicios import normalizar_clave
from apps.cuentas.models import Rol, Usuario
from apps.flota.models import Conductor

from . import estados, servicios
from .models import (
    Actor,
    Canal,
    CuentaPasajero,
    EstadoViaje,
    MetodoPago,
    OrigenCancelacion,
    PagoViaje,
    Pasajero,
    Sentido,
    Viaje,
)

E = EstadoViaje

DIRECCIONES = [
    "Av. Providencia 1234, Providencia",
    "Av. Apoquindo 4500, Las Condes",
    "Av. Vicuña Mackenna 3000, Ñuñoa",
    "Plaza de Armas, Santiago",
    "Av. Pajaritos 2000, Maipú",
    "Av. Kennedy 9001, Vitacura",
    "Gran Avenida 5000, San Miguel",
    "Av. La Florida 8500, La Florida",
]
AEROPUERTO = "Aeropuerto Arturo Merino Benítez, Pudahuel"

# Camino de estados desde SOLICITADO hasta cada estado final, con el actor de cada paso.
CAMINO = [
    (E.ASIGNADO, Actor.DESPACHADOR),
    (E.ACEPTADO, Actor.CONDUCTOR),
    (E.EN_CAMINO, Actor.CONDUCTOR),
    (E.EN_ZONA, Actor.SISTEMA),
    (E.PASAJERO_A_BORDO, Actor.CONDUCTOR),
    (E.FINALIZADO, Actor.CONDUCTOR),
]

# (estado final, canal, sentido, horas desde ahora, conductor) — 15 por empresa.
# Los estados en ejecución se reparten entre las dos empresas para no repetir conductor (RN-03).
VIAJES = {
    0: [
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.URBANO, 3, None),
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.DESDE_AEROPUERTO, 6, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 1, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.URBANO, 2, None),
        (E.SOLICITADO, Canal.CONVENIO, Sentido.HACIA_AEROPUERTO, 4, None),
        (E.SOLICITADO, Canal.WHATSAPP, Sentido.URBANO, 26, None),
        (E.ASIGNADO, Canal.TELEFONO, Sentido.URBANO, 0.5, 0),
        (E.ACEPTADO, Canal.TELEFONO, Sentido.HACIA_AEROPUERTO, 0.75, 2),
        (E.EN_CAMINO, Canal.CONVENIO, Sentido.URBANO, 0.2, 1),
        (E.FINALIZADO, Canal.TELEFONO, Sentido.URBANO, -2, 0),
        (E.FINALIZADO, Canal.WEB, Sentido.DESDE_AEROPUERTO, -5, 1),
        (E.FINALIZADO, Canal.CONVENIO, Sentido.HACIA_AEROPUERTO, -8, 2),
        (E.FINALIZADO, Canal.WHATSAPP, Sentido.URBANO, -24, 3),
        (E.CANCELADO, Canal.TELEFONO, Sentido.URBANO, 5, None),
        (E.CANCELADO, Canal.WEB, Sentido.URBANO, 7, None),
    ],
    1: [
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.URBANO, 2, None),
        (E.PENDIENTE_CONFIRMACION, Canal.WEB, Sentido.HACIA_AEROPUERTO, 9, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 1.5, None),
        (E.SOLICITADO, Canal.WHATSAPP, Sentido.URBANO, 3, None),
        (E.SOLICITADO, Canal.CONVENIO, Sentido.URBANO, 5, None),
        (E.SOLICITADO, Canal.TELEFONO, Sentido.HACIA_AEROPUERTO, 28, None),
        (E.EN_ZONA, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 0, 1),
        (E.PASAJERO_A_BORDO, Canal.CONVENIO, Sentido.URBANO, -0.3, 0),
        (E.ASIGNADO, Canal.WHATSAPP, Sentido.URBANO, 0.6, 2),
        (E.FINALIZADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, -3, 0),
        (E.FINALIZADO, Canal.WEB, Sentido.URBANO, -6, 2),
        (E.FINALIZADO, Canal.TELEFONO, Sentido.HACIA_AEROPUERTO, -10, 3),
        (E.FINALIZADO, Canal.CONVENIO, Sentido.URBANO, -27, 1),
        (E.CANCELADO, Canal.TELEFONO, Sentido.DESDE_AEROPUERTO, 4, None),
        (E.CANCELADO, Canal.WEB, Sentido.URBANO, 8, None),
    ],
}

TARIFAS = [12000, 18500, 25000, 32000, 9800]


def asegurar_convenio(empresa, numero_empresa: int, password: str) -> Convenio:
    """HU-34: convenio aprobado con la cuenta de su encargado (rol CONVENIO). Idempotente: si la cuenta
    `convenio@<slug>.example` ya tiene su convenio, no toca nada (tampoco su clave). Una base cargada antes de
    HU-34 tiene el convenio demo sin cuenta: se le asigna una en vez de crear otro."""
    email = f"convenio@{empresa.slug}.example"
    if not empresa.modulo_cuentas:
        return _asegurar_convenio_con_clave(empresa, numero_empresa, password, email)
    existente = Convenio.objects.filter(empresa=empresa, usuario__email=email).first()
    if existente is not None:
        return existente
    usuario = Usuario.objects.filter(email=email).first()
    if usuario is None:
        usuario = Usuario(
            empresa=empresa, email=email, nombre=f"Encargada Demo {numero_empresa + 1}", rol=Rol.CONVENIO
        )
        usuario.set_password(password)
        usuario.save()
    sin_cuenta = Convenio.objects.filter(
        empresa=empresa, usuario__isnull=True, estado=EstadoConvenio.APROBADO
    ).first()
    if sin_cuenta is not None:
        sin_cuenta.usuario = usuario
        sin_cuenta.encargado_nombre = sin_cuenta.encargado_nombre or usuario.nombre
        sin_cuenta.save(update_fields=["usuario", "encargado_nombre"])
        return sin_cuenta
    cuerpo = str(96000000 + numero_empresa)
    return Convenio.objects.create(
        empresa=empresa,
        cliente_nombre=f"Minera Demo {numero_empresa + 1} S.A.",
        cliente_rut=f"{cuerpo}-{digito_verificador(cuerpo)}",
        direccion="Av. Apoquindo 3000, Las Condes",
        encargado_nombre=usuario.nombre,
        encargado_telefono=f"+5690002{numero_empresa}001",
        estado=EstadoConvenio.APROBADO,
        usuario=usuario,
    )


def _asegurar_convenio_con_clave(empresa, numero_empresa: int, password: str, email: str) -> Convenio:
    """CC-23: sin el módulo de cuentas, el convenio demo no tiene cuenta: pide en el formulario público con
    `convenio@<slug>.example` y la clave del convenio, que en los datos demo es `DATOS_DEMO_PASSWORD` (solo se
    guarda su hash, como al aprobar). Idempotente: una clave que ya existe no cambia (el administrador pudo
    regenerarla). Una base cargada antes tiene el convenio con cuenta: se le quita la cuenta y esta queda
    inactiva (no se borra)."""
    convenio = (
        Convenio.objects.filter(empresa=empresa, contacto_correo=email).first()
        or Convenio.objects.filter(empresa=empresa, usuario__email=email).first()
    )
    if convenio is None:
        cuerpo = str(96000000 + numero_empresa)
        convenio = Convenio.objects.create(
            empresa=empresa,
            cliente_nombre=f"Minera Demo {numero_empresa + 1} S.A.",
            cliente_rut=f"{cuerpo}-{digito_verificador(cuerpo)}",
            direccion="Av. Apoquindo 3000, Las Condes",
            encargado_nombre=f"Encargada Demo {numero_empresa + 1}",
            encargado_telefono=f"+5690002{numero_empresa}001",
            estado=EstadoConvenio.APROBADO,
            contacto_correo=email,
        )
    elif convenio.usuario_id is not None:
        cuenta = convenio.usuario
        convenio.usuario = None
        convenio.contacto_correo = email
        convenio.save(update_fields=["usuario", "contacto_correo"])
        cuenta.activo = False
        cuenta.save(update_fields=["activo"])
    if not convenio.clave_hash:
        convenio.clave_hash = make_password(normalizar_clave(password))
        convenio.clave_version += 1
        convenio.clave_generada_en = timezone.now()
        convenio.save(update_fields=["clave_hash", "clave_version", "clave_generada_en"])
    return convenio


def asegurar_pasajero(empresa, numero_empresa: int, password: str) -> CuentaPasajero | None:
    """HU-35 / CC-18: cuenta demo activa de pasajero en empresas con `modulo_cuentas`.

    Idempotente: si `pasajero@<slug>.example` ya tiene cuenta y viajes propios, no los duplica.
    """
    if not empresa.modulo_cuentas:
        return None
    email = f"pasajero@{empresa.slug}.example"
    nombre = f"Camila Pasajera Demo {numero_empresa + 1}"
    usuario = Usuario.objects.filter(email=email).first()
    if usuario is None:
        usuario = Usuario(empresa=empresa, email=email, nombre=nombre, rol=Rol.PASAJERO, activo=True)
        usuario.set_password(password)
        usuario.save()
    ahora = timezone.now().replace(second=0, microsecond=0)
    cuenta = CuentaPasajero.objects.filter(usuario=usuario).select_related("pasajero").first()
    if cuenta is None:
        telefono = f"+5690003{numero_empresa}001"
        pasajero, _ = Pasajero.objects.get_or_create(
            empresa=empresa,
            telefono=telefono,
            defaults={"nombre": usuario.nombre, "verificado_en": ahora, "privacidad_aceptada_en": ahora},
        )
        cuenta = CuentaPasajero.objects.create(
            usuario=usuario,
            empresa=empresa,
            nombre=usuario.nombre,
            telefono=telefono,
            pasajero=pasajero,
            confirmada_en=ahora,
            privacidad_aceptada_en=ahora,
            privacidad_version=settings.AVISO_PRIVACIDAD_VERSION,
            acepta_avisos_correo=True,
        )
    if Viaje.objects.filter(empresa=empresa, pasajero=cuenta.pasajero).exists():
        return cuenta

    datos_pasajero = {"nombre": cuenta.nombre, "telefono": cuenta.telefono}
    servicios.crear_viaje(
        empresa=empresa,
        datos={
            "pasajero": datos_pasajero,
            "convenio": None,
            "sentido": Sentido.DESDE_AEROPUERTO,
            "origen_dir": AEROPUERTO,
            "destino_dir": DIRECCIONES[0],
            "recogida_en": ahora + timedelta(hours=5),
            "tarifa": 18500,
            "vuelo": {"numero": "LA450", "hora_programada": ahora + timedelta(hours=4, minutes=40)},
        },
        canal=Canal.WEB,
        estado_inicial=E.SOLICITADO,
        actor=Actor.PASAJERO,
        usuario=usuario,
        validar_futuro=False,
    )
    conductor = Conductor.objects.filter(usuario__empresa=empresa).order_by("id").first()
    if conductor is not None:
        despachador = empresa.usuarios.get(rol=Rol.DESPACHADOR)
        recogida_pasada = ahora - timedelta(days=2)
        finalizado = servicios.crear_viaje(
            empresa=empresa,
            datos={
                "pasajero": datos_pasajero,
                "convenio": None,
                "sentido": Sentido.HACIA_AEROPUERTO,
                "origen_dir": DIRECCIONES[1],
                "destino_dir": AEROPUERTO,
                "recogida_en": recogida_pasada,
                "tarifa": 25000,
                "vuelo": None,
            },
            canal=Canal.WEB,
            estado_inicial=E.SOLICITADO,
            actor=Actor.PASAJERO,
            usuario=usuario,
            validar_futuro=False,
        )
        vehiculo = conductor.vehiculo_activo or conductor.asociaciones.first().vehiculo
        turno = conductor.turnos.filter(hora_inicio__lte=recogida_pasada).order_by("-hora_inicio").first()
        for estado, actor in CAMINO:
            actor_usuario = (
                despachador
                if actor == Actor.DESPACHADOR
                else conductor.usuario
                if actor == Actor.CONDUCTOR
                else None
            )
            extra = {"conductor": conductor, "vehiculo": vehiculo} if estado == E.ASIGNADO else {}
            if estado == E.ACEPTADO:
                extra["turno"] = turno
            estados.transicionar(finalizado, estado, actor=actor, usuario=actor_usuario, **extra)
            if estado == E.FINALIZADO:
                PagoViaje.objects.create(
                    viaje=finalizado,
                    metodo=MetodoPago.TARJETA,
                    monto=25000,
                    registrado_en=recogida_pasada + timedelta(minutes=45),
                )
    return cuenta


def cargar(empresa, numero_empresa: int, conductores, faker, password: str) -> int:
    """Crea los viajes de la empresa si todavía no tiene. Devuelve cuántos creó."""
    if Viaje.objects.filter(empresa=empresa).exists():
        return 0
    despachador = empresa.usuarios.get(rol=Rol.DESPACHADOR)
    convenio = asegurar_convenio(empresa, numero_empresa, password)
    pasajeros = [
        {"nombre": faker.name(), "telefono": f"+5690001{numero_empresa}{i:03d}"} for i in range(1, 9)
    ]
    ahora = timezone.now().replace(second=0, microsecond=0)

    for n, (final, canal, sentido, horas, i_conductor) in enumerate(VIAJES[numero_empresa]):
        recogida = ahora + timedelta(hours=horas)
        origen = AEROPUERTO if sentido == Sentido.DESDE_AEROPUERTO else DIRECCIONES[n % len(DIRECCIONES)]
        destino = (
            AEROPUERTO if sentido == Sentido.HACIA_AEROPUERTO else DIRECCIONES[(n + 3) % len(DIRECCIONES)]
        )
        vuelo = None
        if sentido == Sentido.DESDE_AEROPUERTO:
            vuelo = {"numero": f"LA{300 + n}", "hora_programada": recogida - timedelta(minutes=20)}
        datos = {
            "pasajero": pasajeros[n % len(pasajeros)],
            "convenio": convenio if canal == Canal.CONVENIO else None,
            "sentido": sentido,
            "origen_dir": origen,
            "destino_dir": destino,
            "recogida_en": recogida,
            "tarifa": TARIFAS[n % len(TARIFAS)],
            "vuelo": vuelo,
        }
        desde_portal = canal == Canal.WEB
        viaje = servicios.crear_viaje(
            empresa=empresa,
            datos=datos,
            canal=canal,
            estado_inicial=E.PENDIENTE_CONFIRMACION if desde_portal else E.SOLICITADO,
            actor=Actor.PASAJERO if desde_portal else Actor.DESPACHADOR,
            usuario=None if desde_portal else despachador,
            validar_futuro=False,
        )
        if final == E.PENDIENTE_CONFIRMACION:
            continue
        if final == E.CANCELADO and desde_portal:
            estados.transicionar(
                viaje,
                E.CANCELADO,
                actor=Actor.SISTEMA,
                motivo_cancelacion="Sin confirmación por WhatsApp dentro del plazo (RN-06).",
                origen_cancelacion=OrigenCancelacion.SISTEMA,
            )
            continue
        if desde_portal:
            estados.transicionar(viaje, E.SOLICITADO, actor=Actor.PASAJERO)
        if final == E.CANCELADO:
            servicios.cancelar_viaje(viaje, motivo="El pasajero desistió por teléfono.", usuario=despachador)
            continue
        if final == E.SOLICITADO:
            continue
        conductor = conductores[i_conductor]
        for estado, actor in CAMINO:
            usuario = (
                despachador
                if actor == Actor.DESPACHADOR
                else conductor.usuario
                if actor == Actor.CONDUCTOR
                else None
            )
            extra = (
                {
                    "conductor": conductor,
                    "vehiculo": conductor.vehiculo_activo or conductor.asociaciones.first().vehiculo,
                }
                if estado == E.ASIGNADO
                else {}
            )
            if estado == E.ACEPTADO:
                # HU-31: el turno del conductor que contiene la recogida, si lo hay.
                extra["turno"] = (
                    conductor.turnos.filter(hora_inicio__lte=recogida).order_by("-hora_inicio").first()
                )
            estados.transicionar(viaje, estado, actor=actor, usuario=usuario, **extra)
            if estado == E.FINALIZADO:
                # RN-10: ningún viaje finaliza sin método y monto.
                PagoViaje.objects.create(
                    viaje=viaje,
                    metodo=MetodoPago.EFECTIVO if n % 3 else MetodoPago.TARJETA,
                    monto=TARIFAS[n % len(TARIFAS)],
                    registrado_en=recogida + timedelta(minutes=40),
                )
            if estado == final:
                break
    asegurar_vuelos_demo_vigentes(empresa)
    return len(VIAJES[numero_empresa])
