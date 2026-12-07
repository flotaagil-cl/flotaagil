"""Generación dinámica e idempotente de vuelos demo para desarrollo (HU-27, HU-69)."""

from datetime import datetime, time, timedelta

from django.conf import settings
from django.contrib.gis.geos import Point
from django.db import transaction
from django.utils import timezone

from apps.integraciones.vuelos import DatosVuelo, designador, origen_desarrollo
from apps.reservas.models import Actor, Canal, EstadoViaje, HistorialEstado, Pasajero, Sentido, Viaje

from . import monitoreo
from .models import EstadoVuelo, Vuelo

AEROPUERTO_DIR = "Aeropuerto Arturo Merino Benítez, Pudahuel"
AEROPUERTO_PUNTO = Point(-70.7858, -33.3930, srid=4326)
DESTINOS_GEO = {
    "Av. Providencia 1234, Providencia": Point(-70.6140, -33.4255, srid=4326),
    "Av. Apoquindo 4500, Las Condes": Point(-70.5778, -33.4106, srid=4326),
    "Av. Apoquindo 3000, Las Condes": Point(-70.5778, -33.4106, srid=4326),
    "Plaza de Armas, Santiago": Point(-70.6506, -33.4372, srid=4326),
    "Av. Vicuña Mackenna 3000, Ñuñoa": Point(-70.5975, -33.4569, srid=4326),
    "Av. Kennedy 9001, Vitacura": Point(-70.5750, -33.3850, srid=4326),
    "Gran Av. José Miguel Carrera 4800, San Miguel": Point(-70.6520, -33.4970, srid=4326),
}
DESTINO_PUNTO = Point(-70.6140, -33.4255, srid=4326)

# 6 vuelos diarios estrictamente por fecha: nacionales a tiempo, internacionales (margen 35 min)
# y aterrizado temprano para hoy. El único caso demorado (+25 min) es el vuelo compartido LA 415 de hoy.
PARRILLA_VUELOS_DEMO = (
    {
        "numero": "LA 305",
        "hora": time(7, 45),
        "origen_icao": "SCTE",
        "estado_hoy": EstadoVuelo.ATERRIZADO,
        "estado_futuro": EstadoVuelo.PROGRAMADO,
        "demora_min": 0,
        "destino": "Av. Providencia 1234, Providencia",
        "tarifa": 22000,
    },
    {
        "numero": "LA 310",
        "hora": time(11, 30),
        "origen_icao": "SCFA",
        "estado_hoy": EstadoVuelo.PROGRAMADO,
        "estado_futuro": EstadoVuelo.PROGRAMADO,
        "demora_min": 0,
        "destino": "Av. Apoquindo 4500, Las Condes",
        "tarifa": 22000,
    },
    {
        "numero": "H2 204",
        "hora": time(14, 15),
        "origen_icao": "SCIE",
        "estado_hoy": EstadoVuelo.PROGRAMADO,
        "estado_futuro": EstadoVuelo.PROGRAMADO,
        "demora_min": 0,
        "destino": "Plaza de Armas, Santiago",
        "tarifa": 18000,
    },
    {
        "numero": "LA 350",
        "hora": time(17, 20),
        "origen_icao": "SCPE",
        "estado_hoy": EstadoVuelo.PROGRAMADO,
        "estado_futuro": EstadoVuelo.PROGRAMADO,
        "demora_min": 0,
        "destino": "Av. Vicuña Mackenna 3000, Ñuñoa",
        "tarifa": 22000,
    },
    {
        "numero": "LA 800",
        "hora": time(19, 20),
        "origen_icao": "KMIA",
        "estado_hoy": EstadoVuelo.PROGRAMADO,
        "estado_futuro": EstadoVuelo.PROGRAMADO,
        "demora_min": 0,
        "destino": "Av. Kennedy 9001, Vitacura",
        "tarifa": 22000,
    },
    {
        "numero": "JA 712",
        "hora": time(21, 10),
        "origen_icao": "SAEZ",
        "estado_hoy": EstadoVuelo.PROGRAMADO,
        "estado_futuro": EstadoVuelo.PROGRAMADO,
        "demora_min": 0,
        "destino": "Av. Apoquindo 3000, Las Condes",
        "tarifa": 22000,
    },
)

VUELO_COMPARTIDO_HOY = {
    "numero": "LA 415",
    "hora": time(16, 40),
    "origen_icao": "SCFA",
    "demora_min": 25,
    "reservas": (
        ("Camila Fuentes", "+56900090001", "Av. Apoquindo 4500, Las Condes", 22000),
        ("Tomás Herrera", "+56900090006", "Gran Av. José Miguel Carrera 4800, San Miguel", 18000),
    ),
}

PASAJEROS_DEMO = (
    ("Camila Fuentes", "+56900090001"),
    ("Matías Riquelme", "+56900090002"),
    ("Valentina Soto", "+56900090003"),
    ("Sebastián Morales", "+56900090004"),
    ("Javiera Contreras", "+56900090005"),
    ("Tomás Herrera", "+56900090006"),
)


def _modo_desarrollo_sin_api() -> bool:
    return bool(settings.DEBUG) and not getattr(settings, "FLIGHTAWARE_API_KEY", "")


def _crear_viaje_con_vuelo(
    *,
    empresa,
    pasajero: Pasajero,
    destino: str,
    recogida_en: datetime,
    tarifa: int,
    numero: str,
    fecha,
    programada: datetime,
    estimada: datetime | None,
    estado_vuelo: str,
    origen_icao: str,
    ciudad: str | None,
    aeropuerto: str | None,
) -> Vuelo:
    from apps.reservas import cotizacion

    viaje = Viaje.objects.create(
        empresa=empresa,
        pasajero=pasajero,
        canal=Canal.TELEFONO,
        sentido=Sentido.DESDE_AEROPUERTO,
        origen_dir=AEROPUERTO_DIR,
        origen_geo=AEROPUERTO_PUNTO,
        destino_dir=destino,
        destino_geo=DESTINOS_GEO.get(destino, DESTINO_PUNTO),
        recogida_en=recogida_en,
        tarifa=tarifa,
        km_estimados=18,
        minutos_estimados=30,
        estado=EstadoViaje.SOLICITADO,
    )
    HistorialEstado.objects.create(
        viaje=viaje,
        estado_anterior=None,
        estado_nuevo=EstadoViaje.SOLICITADO,
        actor=Actor.SISTEMA,
    )
    cotizacion.cotizar(viaje, fijar=True)
    return Vuelo.objects.create(
        viaje=viaje,
        numero=numero,
        fecha=fecha,
        hora_programada=programada,
        hora_estimada=estimada,
        estado_vuelo=estado_vuelo,
        origen_icao=origen_icao,
        origen_ciudad=ciudad,
        origen_aeropuerto=aeropuerto,
        ultima_consulta_en=timezone.now(),
    )


def asegurar_vuelos_demo_vigentes(empresa) -> int:
    """Genera de forma idempotente 6 vuelos diarios (hoy, mañana y pasado mañana) en modo desarrollo,
    más el caso compartido de hoy (2 reservas en LA 415 con +25 min y 1 sola alerta conjunta).

    Solo corre cuando `settings.DEBUG` está activo y no existe `FLIGHTAWARE_API_KEY`.
    Devuelve la cantidad de vuelos nuevos creados.
    """
    if not _modo_desarrollo_sin_api():
        return 0

    hoy = timezone.localdate()
    dias = [hoy + timedelta(days=offset) for offset in range(3)]
    configuracion = empresa.configuracion
    creados = 0

    with transaction.atomic():
        for offset, dia in enumerate(dias):
            existentes = set(
                Vuelo.objects.filter(viaje__empresa=empresa, fecha=dia).values_list("numero", flat=True)
            )
            existentes_norm = {designador(n) for n in existentes}

            for idx, spec in enumerate(PARRILLA_VUELOS_DEMO):
                numero = spec["numero"]
                if designador(numero) in existentes_norm:
                    continue

                nombre_pax, fono_pax = PASAJEROS_DEMO[idx % len(PASAJEROS_DEMO)]
                pasajero, _ = Pasajero.objects.get_or_create(
                    empresa=empresa, telefono=fono_pax, defaults={"nombre": nombre_pax}
                )

                programada = timezone.make_aware(datetime.combine(dia, spec["hora"]))
                demora = spec["demora_min"]
                estimada = programada + timedelta(minutes=demora) if demora else None
                estado = spec["estado_hoy"] if offset == 0 else spec["estado_futuro"]
                origen_icao = spec["origen_icao"]
                ciudad, aeropuerto = origen_desarrollo(origen_icao)
                margen_min = (
                    configuracion.margen_internacional_min
                    if monitoreo.es_internacional(origen_icao)
                    else configuracion.margen_nacional_min
                )

                vuelo = _crear_viaje_con_vuelo(
                    empresa=empresa,
                    pasajero=pasajero,
                    destino=spec["destino"],
                    recogida_en=programada + timedelta(minutes=margen_min),
                    tarifa=spec["tarifa"],
                    numero=numero,
                    fecha=dia,
                    programada=programada,
                    estimada=estimada,
                    estado_vuelo=estado,
                    origen_icao=origen_icao,
                    ciudad=ciudad,
                    aeropuerto=aeropuerto,
                )
                if demora > 0:
                    monitoreo.aplicar(
                        vuelo.pk,
                        DatosVuelo(numero, programada, estimada, estado, origen_icao, ciudad, aeropuerto),
                    )
                existentes_norm.add(designador(numero))
                creados += 1

        # CU-15 A1: 2 reservas hoy compartiendo LA 415 (+25 min) que disparan 1 sola alerta conjunta.
        comp_num = VUELO_COMPARTIDO_HOY["numero"]
        comp_norm = designador(comp_num)
        compartidos_hoy = [
            v
            for v in Vuelo.objects.filter(viaje__empresa=empresa, fecha=hoy).order_by("id")
            if designador(v.numero) == comp_norm
        ]
        if len(compartidos_hoy) < 2:
            programada = timezone.make_aware(datetime.combine(hoy, VUELO_COMPARTIDO_HOY["hora"]))
            estimada = programada + timedelta(minutes=VUELO_COMPARTIDO_HOY["demora_min"])
            origen_icao = VUELO_COMPARTIDO_HOY["origen_icao"]
            ciudad, aeropuerto = origen_desarrollo(origen_icao)
            recogida_base = programada + timedelta(minutes=configuracion.margen_nacional_min)
            nuevos_vuelos = []
            for idx in range(len(compartidos_hoy), 2):
                nombre_pax, fono_pax, destino, tarifa = VUELO_COMPARTIDO_HOY["reservas"][idx]
                pasajero, _ = Pasajero.objects.get_or_create(
                    empresa=empresa, telefono=fono_pax, defaults={"nombre": nombre_pax}
                )
                vuelo = _crear_viaje_con_vuelo(
                    empresa=empresa,
                    pasajero=pasajero,
                    destino=destino,
                    recogida_en=recogida_base,
                    tarifa=tarifa,
                    numero=comp_num,
                    fecha=hoy,
                    programada=programada,
                    estimada=None,
                    estado_vuelo=EstadoVuelo.PROGRAMADO,
                    origen_icao=origen_icao,
                    ciudad=ciudad,
                    aeropuerto=aeropuerto,
                )
                nuevos_vuelos.append(vuelo)
                creados += 1

            datos_demora = DatosVuelo(
                comp_num, programada, estimada, EstadoVuelo.DEMORADO, origen_icao, ciudad, aeropuerto
            )
            for vuelo in [*compartidos_hoy, *nuevos_vuelos]:
                monitoreo.aplicar(vuelo.pk, datos_demora)

    return creados
