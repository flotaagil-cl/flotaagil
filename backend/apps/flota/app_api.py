"""API de la app del conductor: perfil, consentimiento de ubicación (RN-18) y envío de posiciones GPS.

Solo el rol CONDUCTOR. Cada conductor ve y escribe solo lo suyo (el usuario de la sesión), así que el
aislamiento por empresa (RN-13) queda dado por la cuenta.
"""

from datetime import timedelta

from django.conf import settings
from django.contrib.gis.geos import Point
from django.db import connection, transaction
from django.db.models import Exists, F, OuterRef, Subquery
from django.utils import timezone
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_field
from rest_framework import serializers, status
from rest_framework.exceptions import APIException
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.auditoria.models import Auditoria, Entidad
from apps.comun.permisos import con_roles
from apps.cuentas.models import Rol
from apps.integraciones.geocodificador import coordenadas_reales
from apps.reservas.models import EstadoViaje, HistorialEstado, MetodoPago, Viaje

from . import turnos
from .models import Conductor, EstadoConductor, MotivoTerminoTurno, PosicionGps, Turno
from .serializers import VehiculoAsociadoSerializer, VehiculoDeclaradoSerializer
from .tiempo_real import avisar_indicadores, notificar_conductor

MAX_POR_LOTE = 100
# Estados del viaje en que la posición del conductor se asocia al viaje.
ESTADOS_CON_VIAJE = (
    EstadoViaje.ACEPTADO,
    EstadoViaje.EN_CAMINO,
    EstadoViaje.EN_ZONA,
    EstadoViaje.PASAJERO_A_BORDO,
)
EN_TURNO = (EstadoConductor.DISPONIBLE, EstadoConductor.EN_VIAJE)
# Espacio de los bloqueos consultivos que ponen en serie los lotes de posiciones de cada conductor.
CLAVE_LOTES_GPS = 31_000


class FueraDeTurno(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "fuera_de_turno"
    default_detail = "La ubicación solo se registra en turno (Disponible o En viaje)."


class SinConsentimiento(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "sin_consentimiento"
    default_detail = "Falta el consentimiento informado para registrar la ubicación."


class LugarEnFilaSerializer(serializers.Serializer):
    posicion = serializers.IntegerField(help_text="Su lugar en la fila: 1 es el siguiente (RN-16)")
    total = serializers.IntegerField()
    zona = serializers.CharField()
    ingreso_en = serializers.DateTimeField()


class PerfilConductorSerializer(serializers.ModelSerializer):
    nombre = serializers.CharField(source="usuario.nombre", read_only=True)
    vehiculo_activo = VehiculoDeclaradoSerializer(allow_null=True, read_only=True)
    vehiculos = serializers.SerializerMethodField()
    fila = serializers.SerializerMethodField()
    asignacion_pendiente = serializers.SerializerMethodField()

    class Meta:
        model = Conductor
        fields = [
            "id",
            "nombre",
            "estado",
            "vehiculo_activo",
            "consentimiento_gps_en",
            "vehiculos",
            "fila",
            "asignacion_pendiente",
        ]
        read_only_fields = fields

    @staticmethod
    @extend_schema_field(LugarEnFilaSerializer(allow_null=True))
    def get_fila(conductor):
        from apps.aeropuerto.fila import estado_de

        return estado_de(conductor)

    @staticmethod
    @extend_schema_field(serializers.DictField(allow_null=True))
    def get_asignacion_pendiente(conductor):
        from apps.reservas.asignacion import asignacion_pendiente, datos_para_la_app, vence_en

        asignacion = asignacion_pendiente(conductor)
        if asignacion is None or vence_en(asignacion) <= timezone.now():
            return None
        return datos_para_la_app(asignacion)

    @staticmethod
    @extend_schema_field(VehiculoAsociadoSerializer(many=True))
    def get_vehiculos(conductor):
        activos = [a for a in conductor.asociaciones.all() if a.vehiculo.activo]
        return VehiculoAsociadoSerializer(sorted(activos, key=lambda a: a.vehiculo.patente), many=True).data


class PosicionSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)
    precision_m = serializers.FloatField(min_value=0, required=False, allow_null=True)
    registrada_en = serializers.DateTimeField()


class LotePosicionesSerializer(serializers.Serializer):
    posiciones = PosicionSerializer(many=True, allow_empty=False, max_length=MAX_POR_LOTE)


class ResultadoLoteSerializer(serializers.Serializer):
    recibidas = serializers.IntegerField(help_text="Guardadas ahora")
    repetidas = serializers.IntegerField(help_text="Ya estaban (reenvío del mismo lote)")
    descartadas = serializers.IntegerField(
        help_text="Precisión > 500 m, del futuro o más antiguas que la retención: no se guardan"
    )


def _conductor(request) -> Conductor:
    return (
        Conductor.objects.select_related("usuario", "vehiculo_activo")
        .prefetch_related("asociaciones__vehiculo")
        .get(usuario=request.user)
    )


class _VistaApp(APIView):
    permission_classes = [con_roles(Rol.CONDUCTOR)]


class PerfilView(_VistaApp):
    @extend_schema(
        tags=["app"], summary="Perfil del conductor de la sesión", responses=PerfilConductorSerializer
    )
    def get(self, request):
        return Response(PerfilConductorSerializer(_conductor(request)).data)


class ConsentimientoView(_VistaApp):
    @extend_schema(
        tags=["app"],
        summary="Aceptar el tratamiento de la ubicación (RN-18)",
        request=None,
        responses=PerfilConductorSerializer,
        description="Guarda la fecha de aceptación. Si ya estaba aceptado, la conserva.",
    )
    def post(self, request):
        conductor = _conductor(request)
        if conductor.consentimiento_gps_en is None:
            conductor.consentimiento_gps_en = timezone.now()
            conductor.save(update_fields=["consentimiento_gps_en"])
        return Response(PerfilConductorSerializer(conductor).data)


class PosicionesView(_VistaApp):
    @extend_schema(
        tags=["app"],
        summary="Enviar un lote de posiciones GPS",
        request=LotePosicionesSerializer,
        responses={
            201: ResultadoLoteSerializer,
            409: OpenApiResponse(description="`fuera_de_turno` o `sin_consentimiento` (RN-18)."),
        },
        description=f"Hasta {MAX_POR_LOTE} posiciones por lote. Idempotente: reenviar el mismo lote no "
        "duplica "
        "(única por conductor e instante). Se asocian al viaje en curso del conductor, si hay uno.",
    )
    def post(self, request):
        entrada = LotePosicionesSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        conductor = _conductor(request)
        if conductor.consentimiento_gps_en is None:
            raise SinConsentimiento()
        if conductor.estado not in EN_TURNO:
            raise FueraDeTurno()

        ahora = timezone.now()
        minimo = ahora - timedelta(days=settings.RETENCION_POSICIONES_DIAS)
        maximo = ahora + timedelta(minutes=2)  # tolerancia del reloj del teléfono
        validas, descartadas = [], 0
        for posicion in entrada.validated_data["posiciones"]:
            precision = posicion.get("precision_m")
            if (precision is not None and precision > 500) or not minimo <= posicion[
                "registrada_en"
            ] <= maximo:
                descartadas += 1
                continue
            validas.append(posicion)

        viaje = (
            Viaje.objects.filter(conductor=conductor, estado__in=ESTADOS_CON_VIAJE)
            .order_by("-recogida_en")
            .first()
        )
        nuevas = [
            PosicionGps(
                conductor=conductor,
                viaje=viaje,
                punto=Point(p["lon"], p["lat"], srid=4326),
                precision_m=None if p.get("precision_m") is None else round(p["precision_m"]),
                registrada_en=p["registrada_en"],
            )
            for p in validas
        ]
        with transaction.atomic():
            # En serie por conductor: el conteo de recibidas no se mezcla con otro lote simultáneo.
            # Es un bloqueo consultivo y no de la fila del conductor (CP-14): al insertar posiciones con
            # `viaje_id`, la FK toma KEY SHARE sobre el viaje; con la fila del conductor tomada, eso invertía
            # el orden del sistema (viaje y luego conductor) y podía cruzarse con una cancelación.
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [CLAVE_LOTES_GPS, conductor.pk])
            antes = PosicionGps.objects.filter(conductor=conductor).count()
            previa = PosicionGps.objects.filter(conductor=conductor).order_by("-registrada_en").first()
            PosicionGps.objects.bulk_create(nuevas, ignore_conflicts=True)
            recibidas = PosicionGps.objects.filter(conductor=conductor).count() - antes
            if recibidas:
                # HU-02: el mapa recibe la posición más reciente del lote.
                notificar_conductor(conductor)
                # HU-01: solo si recuperó la señal; las demás posiciones no cambian los indicadores.
                vigencia = timedelta(seconds=settings.POSICION_CONFIABLE_SEGUNDOS)
                if previa is None or previa.registrada_en < ahora - vigencia:
                    avisar_indicadores(request.user.empresa_id)
                # HU-29: ingreso a la fila del aeropuerto, en serie por conductor (una entrada abierta).
                from apps.aeropuerto.fila import registrar_posiciones

                registrar_posiciones(conductor, validas)
        if recibidas:
            # HU-16: EN_ZONA automático por geocerca (import aquí: reservas depende de flota). Va después de
            # soltar la fila del conductor: marcar_en_zona bloquea el viaje, y el orden en todo el sistema es
            # viaje y luego conductor (CP-14). Dentro del bloqueo del conductor podía cruzarse con una
            # cancelación o un cierre forzado del mismo viaje y terminar en deadlock.
            from apps.reservas.ejecucion import marcar_en_zona

            marcar_en_zona(conductor, validas)
        return Response(
            {"recibidas": recibidas, "repetidas": len(validas) - recibidas, "descartadas": descartadas},
            status=status.HTTP_201_CREATED,
        )


# --- Turno (HU-13) ---


class TurnoConflicto(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_code = "turno_no_permitido"
    default_detail = "No se puede cambiar el estado ahora."


class TurnoSerializer(serializers.Serializer):
    estado = serializers.ChoiceField(choices=[EstadoConductor.DISPONIBLE, EstadoConductor.NO_DISPONIBLE])
    vehiculo = serializers.IntegerField(
        required=False,
        allow_null=True,
        help_text="Obligatorio para quedar Disponible con más de un vehículo activo (RN-05).",
    )


def _conflicto(codigo: str, mensaje: str) -> TurnoConflicto:
    return TurnoConflicto(mensaje, code=codigo)


class TurnoView(_VistaApp):
    @extend_schema(
        tags=["app"],
        summary="Empezar o terminar el turno (Disponible / No disponible)",
        request=TurnoSerializer,
        responses={
            200: PerfilConductorSerializer,
            409: OpenApiResponse(
                description="`en_viaje` (RN-03), `sin_consentimiento` (RN-18), `licencia_vencida`, "
                "`sin_vehiculo`, `elegir_vehiculo` (RN-05), `vehiculo_no_disponible` o `vehiculo_ocupado`."
            ),
        },
        description=(
            "Disponible exige consentimiento de ubicación, licencia vigente y declarar el vehículo "
            "del turno: si tiene uno activo se usa ese; si tiene más, hay que elegirlo. Un vehículo "
            "no puede estar declarado por dos conductores en turno. No disponible borra el vehículo "
            "declarado. Desde En viaje no se cambia aquí."
        ),
    )
    def post(self, request):
        entrada = TurnoSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        with transaction.atomic():
            conductor = (
                Conductor.objects.select_for_update(of=("self",))
                .select_related("usuario")
                .get(usuario=request.user)
            )
            if conductor.estado == EstadoConductor.EN_VIAJE:
                raise _conflicto("en_viaje", "Estás en un viaje: el estado cambia al terminarlo (RN-03).")
            previo, vehiculo_previo = conductor.estado, conductor.vehiculo_activo_id
            if entrada.validated_data["estado"] == EstadoConductor.NO_DISPONIBLE:
                conductor.estado, conductor.vehiculo_activo = EstadoConductor.NO_DISPONIBLE, None
                turnos.cerrar(conductor.pk, MotivoTerminoTurno.CONDUCTOR)  # HU-31
            else:
                conductor.vehiculo_activo = self._vehiculo_del_turno(
                    conductor, entrada.validated_data.get("vehiculo")
                )
                conductor.estado = EstadoConductor.DISPONIBLE
                # HU-31: empezar abre un turno; cambiar de vehículo cierra el turno y abre otro.
                if previo == EstadoConductor.NO_DISPONIBLE or conductor.vehiculo_activo_id != vehiculo_previo:
                    ahora = timezone.now()
                    turnos.cerrar(conductor.pk, MotivoTerminoTurno.CONDUCTOR, ahora)
                    turnos.abrir(conductor, conductor.vehiculo_activo, ahora)
            conductor.save(update_fields=["estado", "vehiculo_activo"])
            notificar_conductor(conductor)
            avisar_indicadores(request.user.empresa_id)  # HU-01
            if conductor.estado == EstadoConductor.NO_DISPONIBLE:
                from apps.aeropuerto.fila import salir
                from apps.aeropuerto.models import MotivoSalidaFila

                salir(conductor, MotivoSalidaFila.NO_DISPONIBLE)  # HU-29
        return Response(PerfilConductorSerializer(_conductor(request)).data)

    @staticmethod
    def _vehiculo_del_turno(conductor: Conductor, elegido: int | None):
        if conductor.consentimiento_gps_en is None:
            raise _conflicto(
                "sin_consentimiento", "Acepta el uso de tu ubicación antes de empezar el turno (RN-18)."
            )
        if conductor.licencia_vence <= timezone.localdate():
            raise _conflicto(
                "licencia_vencida", "Tu licencia está vencida. Habla con el administrador de tu empresa."
            )
        activos = [a.vehiculo for a in conductor.asociaciones.select_related("vehiculo") if a.vehiculo.activo]
        if not activos:
            raise _conflicto(
                "sin_vehiculo", "No tienes vehículos activos asociados. Habla con el administrador."
            )
        if elegido is None:
            if len(activos) > 1:
                raise _conflicto("elegir_vehiculo", "Elige el vehículo que usarás en este turno (RN-05).")
            vehiculo = activos[0]
        else:
            vehiculo = next((v for v in activos if v.pk == elegido), None)
            if vehiculo is None:
                raise _conflicto(
                    "vehiculo_no_disponible", "Ese vehículo no está asociado a ti o está inactivo."
                )
        ocupado = (
            Conductor.objects.filter(vehiculo_activo=vehiculo, estado__in=EN_TURNO)
            .exclude(pk=conductor.pk)
            .select_related("usuario")
            .first()
        )
        if ocupado:
            raise _conflicto(
                "vehiculo_ocupado", f"El vehículo {vehiculo.patente} ya está en turno con otro conductor."
            )
        return vehiculo


# --- Mi turno (HU-18) ---


class ViajeDelTurnoSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    finalizado_en = serializers.DateTimeField()
    origen = serializers.CharField()
    destino = serializers.CharField()
    monto = serializers.IntegerField()
    metodo = serializers.ChoiceField(choices=MetodoPago.choices)
    cerrado_por_central = serializers.BooleanField(help_text="Cierre forzado desde el panel (HU-05)")
    # CC-28 (HU-86): lo que debía cobrarse según la tarifa (null sin tarifa o por calcular) y los ajustes.
    debia = serializers.IntegerField(allow_null=True)
    ajustes = serializers.IntegerField(help_text="Ajustes del conductor aplicados o en espera (con signo)")
    ajuste_pendiente = serializers.BooleanField(help_text="Un ajuste espera la aprobación del despacho")


class TotalPorMetodoSerializer(serializers.Serializer):
    metodo = serializers.ChoiceField(choices=MetodoPago.choices)
    viajes = serializers.IntegerField()
    monto = serializers.IntegerField()


class MiTurnoSerializer(serializers.Serializer):
    en_turno = serializers.BooleanField()
    inicio = serializers.DateTimeField(allow_null=True, help_text="NULL si aún no hay un turno registrado")
    fin = serializers.DateTimeField(allow_null=True, help_text="NULL mientras el turno sigue en curso")
    viajes = ViajeDelTurnoSerializer(many=True)
    totales = TotalPorMetodoSerializer(many=True, help_text="Para rendir caja, solo los métodos usados")
    total = serializers.IntegerField()
    total_debia = serializers.IntegerField(
        allow_null=True, help_text="CC-28: suma de lo que debía cobrarse; null si ningún viaje tiene tarifa"
    )
    total_ajustes = serializers.IntegerField()


def _turno_a_mostrar(conductor: Conductor) -> Turno | None:
    """El turno abierto o, fuera de turno, el último (HU-31)."""
    return conductor.turnos.order_by(F("hora_termino").desc(nulls_first=True), "-hora_inicio", "-id").first()


def _viajes_del_turno(turno: Turno | None) -> list[Viaje]:
    """Viajes finalizados del turno (HU-31: los que el conductor aceptó en él), del más antiguo al más
    nuevo."""
    if turno is None:
        return []
    finalizado_en = HistorialEstado.objects.filter(
        viaje=OuterRef("pk"), estado_nuevo=EstadoViaje.FINALIZADO
    ).values("creado_en")[:1]
    viajes = (
        Viaje.objects.filter(turno=turno, estado=EstadoViaje.FINALIZADO, pago__isnull=False)
        .select_related("pago")
        .annotate(
            finalizado_en=Subquery(finalizado_en),
            cerrado_por_central=Exists(
                Auditoria.objects.filter(
                    entidad=Entidad.VIAJE, entidad_id=OuterRef("pk"), accion="CIERRE_FORZADO"
                )
            ),
        )
        .order_by("finalizado_en", "id")
    )
    return list(viajes)


class MiTurnoView(_VistaApp):
    @extend_schema(
        tags=["app"],
        summary="Viajes completados en el turno",
        responses=MiTurnoSerializer,
        description=(
            "Los viajes FINALIZADOS del turno actual o, fuera de turno, del último. "
            "Incluye los cerrados por la central, marcados, y los totales por método de pago."
        ),
    )
    def get(self, request):
        conductor = Conductor.objects.get(usuario=request.user)
        turno = _turno_a_mostrar(conductor)
        viajes = _viajes_del_turno(turno)
        from apps.reservas.cotizacion import del_turno

        cobros = {v.pk: del_turno(v) for v in viajes}  # CC-28 (HU-86)
        debia = [c["debia"] for c in cobros.values() if c["debia"] is not None]
        totales = {
            metodo: {
                "metodo": metodo,
                "viajes": sum(1 for v in viajes if v.pago.metodo == metodo),
                "monto": sum(v.pago.monto for v in viajes if v.pago.metodo == metodo),
            }
            for metodo in MetodoPago.values
        }
        return Response(
            {
                "en_turno": conductor.estado in EN_TURNO,
                "inicio": turno.hora_inicio if turno else None,
                "fin": turno.hora_termino if turno else None,
                "viajes": [
                    {
                        "id": v.pk,
                        "finalizado_en": v.finalizado_en,
                        "origen": v.origen_dir,
                        "destino": v.destino_dir,
                        "monto": v.pago.monto,
                        "metodo": v.pago.metodo,
                        "cerrado_por_central": v.cerrado_por_central,
                        **cobros[v.pk],
                    }
                    for v in viajes
                ],
                "totales": [t for t in totales.values() if t["viajes"]],
                "total": sum(v.pago.monto for v in viajes),
                "total_debia": sum(debia) if debia else None,
                "total_ajustes": sum(c["ajustes"] for c in cobros.values()),
            }
        )


# --- Viaje activo (HU-17) ---


class PuntoSerializer(serializers.Serializer):
    direccion = serializers.CharField()
    lat = serializers.FloatField()
    lon = serializers.FloatField()


class VueloParaLaAppSerializer(serializers.Serializer):
    numero = serializers.CharField()
    hora_programada = serializers.DateTimeField()
    hora_estimada = serializers.DateTimeField(allow_null=True)
    estado_vuelo = serializers.CharField()


class LineaParaLaAppSerializer(serializers.Serializer):
    tipo = serializers.CharField()
    concepto = serializers.CharField()
    monto = serializers.IntegerField()
    estado = serializers.CharField()


class RecargoParaLaAppSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    nombre = serializers.CharField()
    tipo = serializers.CharField()
    valor = serializers.IntegerField()


class PeajesParaLaAppSerializer(serializers.Serializer):
    modo = serializers.CharField()
    paga = serializers.CharField()
    requiere_comprobante = serializers.BooleanField()


class AjusteEnEsperaSerializer(serializers.Serializer):
    linea = serializers.IntegerField()
    monto = serializers.IntegerField()
    estado = serializers.CharField(help_text="PENDIENTE_APROBACION o RECHAZADO")
    motivo_resolucion = serializers.CharField(allow_null=True)
    espera_hasta = serializers.DateTimeField()


class CobroParaLaAppSerializer(serializers.Serializer):
    """CC-28 (HU-83): el precio como lo ve el conductor y lo que puede cambiar al cobrar."""

    estado = serializers.CharField(help_text="ESTIMADA, FIJA o POR_CALCULAR")
    origen = serializers.CharField(allow_null=True)
    nombre = serializers.CharField()
    fuente_km = serializers.CharField(allow_null=True)
    por_calcular = serializers.CharField(allow_null=True)
    al_terminar = serializers.BooleanField(help_text="HU-86: el precio se fija al llegar, con los km del GPS")
    tarifa = serializers.CharField(allow_null=True, help_text="La tarifa en palabras mientras no está fijo")
    total = serializers.IntegerField()
    cobro_esperado = serializers.IntegerField()
    lineas = LineaParaLaAppSerializer(many=True)
    ajuste_conductor = serializers.CharField(help_text="NINGUNO, LIBRE o CON_MOTIVO")
    tope_ajuste = serializers.IntegerField()
    motivos_ajuste = serializers.ListField(child=serializers.CharField())
    recargos_conductor = RecargoParaLaAppSerializer(many=True)
    peajes = PeajesParaLaAppSerializer(allow_null=True)
    ajuste_pendiente = AjusteEnEsperaSerializer(allow_null=True)


class ViajeActivoSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    estado = serializers.CharField()
    pasajero = serializers.CharField(help_text="Nombre del pasajero")
    acompanantes = serializers.ListField(
        child=serializers.CharField(), help_text="CC-23: nombres de los acompañantes, sin cargos ni teléfonos"
    )
    recogida_en = serializers.DateTimeField()
    origen = PuntoSerializer()
    destino = PuntoSerializer()
    vuelo = serializers.CharField(allow_null=True, help_text="Número de vuelo, si es desde el aeropuerto")
    detalle_vuelo = VueloParaLaAppSerializer(
        allow_null=True, help_text="HU-69: el vuelo de llegada con su estado (se lee de la base)"
    )
    en_aeropuerto_a_las = serializers.DateTimeField(
        allow_null=True,
        help_text="HU-69: en las salidas, cuándo debe estar el pasajero en el aeropuerto",
    )
    tarifa = serializers.IntegerField(allow_null=True, help_text="Tarifa acordada (CLP), si la hay")
    cobro = CobroParaLaAppSerializer(allow_null=True, help_text="CC-28: null si la empresa no usa tarifas")
    convenio = serializers.BooleanField(help_text="El viaje pertenece a un convenio")
    hacia = PuntoSerializer(
        help_text="A dónde navegar ahora: el origen hasta subir el pasajero, luego el destino"
    )
    navegar_con = serializers.ChoiceField(
        choices=["COORDENADAS", "DIRECCION"],
        help_text="DIRECCION mientras el geocodificador sea el de desarrollo (DC-30)",
    )


class RespuestaViajeActivoSerializer(serializers.Serializer):
    viaje = ViajeActivoSerializer(allow_null=True)


def _punto(direccion, punto) -> dict:
    return {"direccion": direccion, "lat": punto.y, "lon": punto.x}


class ViajeActivoView(_VistaApp):
    @extend_schema(
        tags=["app"],
        summary="Viaje en curso del conductor",
        responses=RespuestaViajeActivoSerializer,
        description=(
            "El viaje aceptado y no terminado (ACEPTADO, EN_CAMINO, EN_ZONA o PASAJERO_A_BORDO), "
            "con las coordenadas para navegar. `viaje` es null si no hay uno."
        ),
    )
    def get(self, request):
        viaje = (
            Viaje.objects.select_related("pasajero", "vuelo", "empresa__configuracion")
            .filter(conductor__usuario=request.user, estado__in=ESTADOS_CON_VIAJE)
            .order_by("recogida_en")
            .first()
        )
        if viaje is None:
            return Response({"viaje": None})
        from apps.aeropuerto.informacion import en_aeropuerto_a_las
        from apps.reservas.cotizacion import para_la_app

        vuelo = getattr(viaje, "vuelo", None)
        detalle_vuelo = (
            None
            if vuelo is None
            else {
                "numero": vuelo.numero,
                "hora_programada": vuelo.hora_programada,
                "hora_estimada": vuelo.hora_estimada,
                "estado_vuelo": vuelo.estado_vuelo,
            }
        )
        origen = _punto(viaje.origen_dir, viaje.origen_geo)
        destino = _punto(viaje.destino_dir, viaje.destino_geo)
        return Response(
            {
                "viaje": {
                    "id": viaje.pk,
                    "estado": viaje.estado,
                    "pasajero": viaje.pasajero.nombre,
                    # CC-23: solo los nombres; ni cargos ni teléfonos (el conductor no ve datos de contacto).
                    "acompanantes": [a.get("nombre", "") for a in viaje.acompanantes or []],
                    "recogida_en": viaje.recogida_en,
                    "origen": origen,
                    "destino": destino,
                    "vuelo": getattr(vuelo, "numero", None),
                    "detalle_vuelo": detalle_vuelo,
                    "en_aeropuerto_a_las": en_aeropuerto_a_las(viaje, viaje.empresa.configuracion),
                    "tarifa": viaje.tarifa,
                    "cobro": para_la_app(viaje),
                    "convenio": viaje.convenio_id is not None,
                    "hacia": destino if viaje.estado == EstadoViaje.PASAJERO_A_BORDO else origen,
                    "navegar_con": "COORDENADAS" if coordenadas_reales() else "DIRECCION",
                }
            }
        )
