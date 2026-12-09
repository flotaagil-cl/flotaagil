"""Datos sintéticos de flota para datos_demo: vehículos, conductores y sus asociaciones."""

from datetime import timedelta

from django.contrib.gis.geos import Point
from django.utils import timezone

from apps.comun.validadores import digito_verificador

from .models import (
    Conductor,
    ConductorVehiculo,
    EstadoConductor,
    LicenciaClase,
    MotivoTerminoTurno,
    PosicionGps,
    Turno,
    Vehiculo,
)

MODELOS = [
    ("Toyota Yaris", 4),
    ("Hyundai Accent", 4),
    ("Chevrolet Sail", 4),
    ("Kia Rio", 4),
    ("Hyundai H-1", 7),
    ("Suzuki Dzire", 4),
]

# Conductor i: (estado, índice del vehículo activo). El conductor 1 tiene dos vehículos (RN-05).
ESTADOS = [
    (EstadoConductor.DISPONIBLE, 0),
    (EstadoConductor.EN_VIAJE, 1),
    (EstadoConductor.DISPONIBLE, 2),
    (EstadoConductor.DISPONIBLE, 3),
    (EstadoConductor.NO_DISPONIBLE, None),
]

# Posiciones GPS distribuidas para `transportes-andes`: Aeropuerto SCL, En ruta, Oriente, Centro/Sur.
POSICIONES_ANDES = {
    0: (-70.7858, -33.3930),  # Aeropuerto SCL (disponible en fila)
    1: (-70.6350, -33.4280),  # En ruta (EN_VIAJE)
    2: (-70.5980, -33.4180),  # Zona Oriente (Av. Apoquindo / Providencia)
    3: (-70.6510, -33.4490),  # Zona Centro / Sur (Plaza de Armas / Gran Avenida)
}


def cargar(empresa, numero_empresa: int, usuarios_conductores) -> list[Conductor]:
    hoy = timezone.localdate()
    vehiculos = []
    for i, (modelo, capacidad) in enumerate(MODELOS):
        patente = f"DM{chr(65 + numero_empresa)}{chr(65 + i)}{10 + i:02d}"
        vehiculo, _ = Vehiculo.objects.get_or_create(
            patente=patente,
            defaults={
                "empresa": empresa,
                "marca_modelo": modelo,
                "anio": hoy.year - i,
                "capacidad": capacidad,
            },
        )
        vehiculos.append(vehiculo)

    conductores = []
    for i, usuario in enumerate(usuarios_conductores):
        estado, indice_vehiculo = ESTADOS[i]
        vehiculo_activo = vehiculos[indice_vehiculo] if indice_vehiculo is not None else None
        cuerpo_rut = str(15000000 + numero_empresa * 100 + i)
        conductor, creado = Conductor.objects.get_or_create(
            usuario=usuario,
            defaults={
                "rut": f"{cuerpo_rut}-{digito_verificador(cuerpo_rut)}",
                # Patrón evidente de número ficticio: +569 0000 E III.
                "telefono": f"+5690000{numero_empresa}{i + 1:03d}",
                "licencia_clase": LicenciaClase.A3 if i % 2 else LicenciaClase.A2,
                "licencia_vence": hoy + timedelta(days=365 * (i + 1)),
                "estado": estado,
                "vehiculo_activo": vehiculo_activo,
                "consentimiento_gps_en": timezone.now() if estado != EstadoConductor.NO_DISPONIBLE else None,
            },
        )
        if creado:
            ConductorVehiculo.objects.create(conductor=conductor, vehiculo=vehiculos[i])
            if i == 0:
                ConductorVehiculo.objects.create(conductor=conductor, vehiculo=vehiculos[5])
            _turnos(conductor, vehiculos[i])
        else:
            cambios = []
            if conductor.vehiculo_activo_id != (vehiculo_activo.pk if vehiculo_activo else None):
                conductor.vehiculo_activo = vehiculo_activo
                cambios.append("vehiculo_activo")
            if conductor.estado != estado:
                conductor.estado = estado
                cambios.append("estado")
            if estado != EstadoConductor.NO_DISPONIBLE and conductor.consentimiento_gps_en is None:
                conductor.consentimiento_gps_en = timezone.now()
                cambios.append("consentimiento_gps_en")
            if conductor.licencia_vence <= hoy:
                conductor.licencia_vence = hoy + timedelta(days=365 * (i + 1))
                cambios.append("licencia_vence")
            if cambios:
                conductor.save(update_fields=cambios)
            ConductorVehiculo.objects.get_or_create(conductor=conductor, vehiculo=vehiculos[i])
            if i == 0:
                ConductorVehiculo.objects.get_or_create(conductor=conductor, vehiculo=vehiculos[5])
            if not conductor.turnos.exists():
                _turnos(conductor, vehiculos[i])
        conductores.append(conductor)
    return conductores


def asegurar_consistencia_y_gps_demo(empresa, conductores: list[Conductor]) -> None:
    """Asegura consistencia Conductor <-> Turno <-> Viaje activo, GPS recientes (<60s) y FilaAeropuerto."""
    from apps.aeropuerto.models import FilaAeropuerto, Geocerca
    from apps.aeropuerto.zonas import NOMBRE_ZONA_SCL
    from apps.reservas.models import EstadoViaje, Viaje

    ahora = timezone.now().replace(microsecond=0)
    activos_estados = (
        EstadoViaje.ASIGNADO,
        EstadoViaje.ACEPTADO,
        EstadoViaje.EN_CAMINO,
        EstadoViaje.EN_ZONA,
        EstadoViaje.PASAJERO_A_BORDO,
    )

    for idx, conductor in enumerate(conductores):
        tiene_viaje_activo = Viaje.objects.filter(conductor=conductor, estado__in=activos_estados).exists()
        vehiculo_defecto = conductor.vehiculo_activo or (
            conductor.asociaciones.order_by("vehiculo_id").first().vehiculo
            if conductor.asociaciones.exists()
            else None
        )
        if tiene_viaje_activo:
            cambios = []
            if conductor.vehiculo_activo is None and vehiculo_defecto is not None:
                conductor.vehiculo_activo = vehiculo_defecto
                cambios.append("vehiculo_activo")
            if conductor.estado != EstadoConductor.EN_VIAJE:
                conductor.estado = EstadoConductor.EN_VIAJE
                cambios.append("estado")
            if conductor.consentimiento_gps_en is None:
                conductor.consentimiento_gps_en = ahora
                cambios.append("consentimiento_gps_en")
            if cambios:
                conductor.save(update_fields=cambios)
            if not Turno.objects.filter(conductor=conductor, hora_termino__isnull=True).exists():
                Turno.objects.create(
                    conductor=conductor,
                    vehiculo=conductor.vehiculo_activo,
                    hora_inicio=ahora - timedelta(hours=4),
                )
        elif (
            conductor.estado != EstadoConductor.NO_DISPONIBLE
            and not Turno.objects.filter(conductor=conductor, hora_termino__isnull=True).exists()
        ):
            if conductor.vehiculo_activo is None and vehiculo_defecto is not None:
                conductor.vehiculo_activo = vehiculo_defecto
                conductor.save(update_fields=["vehiculo_activo"])
            Turno.objects.create(
                conductor=conductor,
                vehiculo=conductor.vehiculo_activo,
                hora_inicio=ahora - timedelta(hours=4),
            )

        if empresa.slug == "transportes-andes" and idx in POSICIONES_ANDES:
            lon, lat = POSICIONES_ANDES[idx]
            ultima = PosicionGps.objects.filter(conductor=conductor).order_by("-registrada_en").first()
            if ultima is None or (ahora - ultima.registrada_en) > timedelta(seconds=30):
                viaje_en_curso = (
                    Viaje.objects.filter(conductor=conductor, estado__in=activos_estados)
                    .order_by("-id")
                    .first()
                )
                PosicionGps.objects.get_or_create(
                    conductor=conductor,
                    registrada_en=ahora,
                    defaults={
                        "viaje": viaje_en_curso,
                        "punto": Point(lon, lat, srid=4326),
                        "precision_m": 10,
                    },
                )

    if empresa.slug == "transportes-andes" and conductores:
        geocerca = Geocerca.objects.filter(empresa=empresa, nombre=NOMBRE_ZONA_SCL).first()
        primero = conductores[0]
        if (
            geocerca is not None
            and primero.estado == EstadoConductor.DISPONIBLE
            and not FilaAeropuerto.objects.filter(conductor=primero, salida_en__isnull=True).exists()
        ):
            FilaAeropuerto.objects.create(
                geocerca=geocerca,
                conductor=primero,
                ingreso_en=ahora - timedelta(minutes=5),
            )


def _turnos(conductor: Conductor, vehiculo: Vehiculo) -> None:
    """HU-31: los conductores en turno tienen su turno abierto desde hace 4 h; el que está fuera de turno
    tiene
    uno terminado hace 8 h, para que el cierre de caja tenga algo que cuadrar."""
    ahora = timezone.now()
    if conductor.estado == EstadoConductor.NO_DISPONIBLE:
        Turno.objects.create(
            conductor=conductor,
            vehiculo=vehiculo,
            hora_inicio=ahora - timedelta(hours=13),
            hora_termino=ahora - timedelta(hours=8),
            motivo_termino=MotivoTerminoTurno.CONDUCTOR,
        )
    else:
        Turno.objects.create(
            conductor=conductor, vehiculo=conductor.vehiculo_activo, hora_inicio=ahora - timedelta(hours=4)
        )
