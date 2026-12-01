"""API de reservas (HU-03): listar con filtros, crear, ver, editar antes del despacho y cancelar con motivo.
Solo administrador y despachador, y solo viajes de su empresa (RN-13). No hay borrado."""

from django.db.models import F, Prefetch
from drf_spectacular.utils import OpenApiResponse, extend_schema, extend_schema_view, inline_serializer
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.aeropuerto import monitoreo
from apps.aeropuerto.models import AlertaVuelo
from apps.comun.permisos import AisladoPorEmpresaMixin, con_modulo
from apps.cuentas.models import Modulo

from . import asignacion, avisos, contingencia, servicios
from .estados import actor_de
from .filtros import ViajeFiltro
from .models import EstadoViaje, Viaje
from .serializers import (
    AsignarSerializer,
    CancelarSerializer,
    CandidatoSerializer,
    DecidirRecogidaSerializer,
    ForzarCierreSerializer,
    ReservaContingenciaSerializer,
    ViajeCrearSerializer,
    ViajeDetalleSerializer,
    ViajeEditarSerializer,
    ViajeSerializer,
)
from .tipos_aviso import AVISO_CONFIRMACION

CONFLICTO = OpenApiResponse(description="La reserva no admite la operación en su estado actual")


@extend_schema_view(
    list=extend_schema(summary="Listar reservas", tags=["reservas"]),
    retrieve=extend_schema(summary="Detalle de una reserva con su historial", tags=["reservas"]),
)
class ViajeViewSet(
    AisladoPorEmpresaMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Viaje.objects.select_related(
        "pasajero",
        "conductor__usuario",
        "vehiculo",
        "convenio",
        "vuelo",
        "empresa__configuracion",
        "cotizacion",  # CC-28 (HU-83)
    )
    # HU-75 (DC-79): módulo Reservas.
    permission_classes = [con_modulo(Modulo.RESERVAS)]
    filterset_class = ViajeFiltro
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        queryset = (
            super()
            .get_queryset()
            .prefetch_related(
                Prefetch(
                    "alertas_vuelo",
                    queryset=AlertaVuelo.objects.filter(atendida_en__isnull=True).order_by("-id"),
                    to_attr="alertas_abiertas",
                )
            )
        )
        if self.action == "retrieve":
            queryset = queryset.prefetch_related("historial__usuario")
        return queryset

    def get_serializer_class(self):
        return ViajeDetalleSerializer if self.action == "retrieve" else ViajeSerializer

    @extend_schema(
        summary="Ingresar una reserva",
        tags=["reservas"],
        request=ViajeCrearSerializer,
        responses={201: ViajeDetalleSerializer},
        description="Queda en SOLICITADO. El vuelo solo se acepta en viajes desde el aeropuerto.",
    )
    def create(self, request):
        entrada = ViajeCrearSerializer(data=request.data, context={"request": request})
        entrada.is_valid(raise_exception=True)
        datos = dict(entrada.validated_data)
        viaje = servicios.crear_viaje(
            empresa=request.user.empresa,
            datos=datos,
            canal=datos.pop("canal"),
            estado_inicial=EstadoViaje.SOLICITADO,
            actor=actor_de(request.user),
            usuario=request.user,
        )
        avisos.programar(viaje.pk, AVISO_CONFIRMACION)  # HU-21
        return Response(
            ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data, status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Editar una reserva antes del despacho",
        tags=["reservas"],
        request=ViajeEditarSerializer,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
    )
    def partial_update(self, request, pk=None):
        viaje = self.get_object()
        entrada = ViajeEditarSerializer(data=request.data, context={"request": request})
        entrada.is_valid(raise_exception=True)
        servicios.editar_viaje(viaje, dict(entrada.validated_data))
        return Response(ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data)

    @extend_schema(
        summary="Cancelar una reserva con motivo",
        tags=["reservas"],
        request=CancelarSerializer,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
    )
    @action(detail=True, methods=["post"])
    def cancelar(self, request, pk=None):
        viaje = self.get_object()
        entrada = CancelarSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        servicios.cancelar_viaje(viaje, motivo=entrada.validated_data["motivo"], usuario=request.user)
        return Response(ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data)

    @extend_schema(
        summary="Confirmar por teléfono una reserva pendiente (CC-22)",
        tags=["reservas"],
        request=None,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
        description="HU-52: para las reservas «Sin confirmar» (o pendientes) que el despacho confirma "
        "llamando al pasajero. Queda en el historial y en la auditoría.",
    )
    @action(detail=True, methods=["post"], url_path="confirmar-telefono")
    def confirmar_telefono(self, request, pk=None):
        viaje = servicios.confirmar_por_telefono(self.get_object(), usuario=request.user)
        return Response(ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data)

    @extend_schema(
        summary="Conductores para una reserva de contingencia",
        tags=["reservas"],
        responses=inline_serializer(
            "ConductorContingencia",
            {"id": serializers.IntegerField(), "nombre": serializers.CharField()},
            many=True,
        ),
        description="HU-32: todos los conductores de la empresa, activos o no, para anotar quién viajó.",
    )
    @action(
        detail=False,
        methods=["get"],
        url_path="contingencia/conductores",
        pagination_class=None,
        filter_backends=[],
    )
    def conductores_contingencia(self, request):
        from apps.flota.models import Conductor

        filas = (
            Conductor.objects.filter(usuario__empresa_id=request.user.empresa_id)
            .order_by("usuario__nombre")
            .values("id", nombre=F("usuario__nombre"))
        )
        return Response(list(filas))

    @extend_schema(
        summary="Ingresar una reserva de contingencia",
        tags=["reservas"],
        request=ReservaContingenciaSerializer,
        responses={201: ViajeDetalleSerializer, 400: OpenApiResponse(description="Datos o horas inválidos")},
        description=(
            "HU-32 (DC-33): un viaje anotado durante una caída, ya FINALIZADO (conductor, método y monto) o "
            "CANCELADO (motivo), con sus horas reales: pasadas y de hasta `contingencia_max_dias` atrás. El "
            "historial queda marcado como contingencia, sin avisos ni encuesta. Queda en auditoría "
            "(`RESERVA_CONTINGENCIA`)."
        ),
    )
    @action(detail=False, methods=["post"], url_path="contingencia")
    def contingencia(self, request):
        entrada = ReservaContingenciaSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        viaje = contingencia.crear(request.user.empresa, entrada.validated_data, usuario=request.user)
        return Response(
            ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data, status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Forzar el cierre o la anulación de un viaje en curso",
        tags=["reservas"],
        request=ForzarCierreSerializer,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
        description=(
            "HU-05: solo con el pasajero a bordo, si el conductor no puede hacerlo desde la app. "
            "Anular exige motivo; cerrar exige además método y monto (RN-10). "
            "Queda en auditoría con el responsable (RN-11)."
        ),
    )
    @action(detail=True, methods=["post"], url_path="forzar-cierre")
    def forzar_cierre(self, request, pk=None):
        viaje = self.get_object()
        entrada = ForzarCierreSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        datos = entrada.validated_data
        if datos["accion"] == "ANULAR":
            servicios.anular_forzado(viaje, motivo=datos["motivo"], usuario=request.user)
        else:
            servicios.cerrar_forzado(
                viaje,
                motivo=datos["motivo"],
                metodo=datos["metodo"],
                monto=datos["monto"],
                usuario=request.user,
            )
        return Response(ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data)

    def _decidir_recogida(self, request, decision):
        viaje = self.get_object()
        entrada = DecidirRecogidaSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        decision(viaje, usuario=request.user, esperada=entrada.validated_data["recogida_propuesta"])
        return Response(ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data)

    @extend_schema(
        summary="Confirmar la nueva hora de recogida",
        tags=["reservas"],
        request=DecidirRecogidaSerializer,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
        description="RN-02: la recogida solo cambia con esta confirmación. Queda en auditoría (HU-27).",
    )
    @action(detail=True, methods=["post"], url_path="confirmar-recogida")
    def confirmar_recogida(self, request, pk=None):
        return self._decidir_recogida(request, monitoreo.confirmar)

    @extend_schema(
        summary="Descartar la nueva hora de recogida",
        tags=["reservas"],
        request=DecidirRecogidaSerializer,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
        description="Mantiene la recogida. Esa ETA no se vuelve a proponer. Queda en auditoría (HU-27).",
    )
    @action(detail=True, methods=["post"], url_path="descartar-recogida")
    def descartar_recogida(self, request, pk=None):
        return self._decidir_recogida(request, monitoreo.descartar)

    @extend_schema(
        summary="Conductores disponibles para asignar",
        tags=["reservas"],
        responses=CandidatoSerializer(many=True),
        description="Disponibles de la empresa con vehículo y sin viaje en ejecución (RN-01, RN-03), los más "
        "aptos primero: por distancia y, ante diferencias de menos de 1 km, por tiempo sin viaje (HU-04). "
        "Solo informa: nada se asigna sin confirmación (RN-02).",
    )
    @action(detail=True, methods=["get"], pagination_class=None)
    def candidatos(self, request, pk=None):
        return Response(CandidatoSerializer(asignacion.candidatos(self.get_object()), many=True).data)

    @extend_schema(
        summary="Asignar la reserva a un conductor",
        tags=["reservas"],
        request=AsignarSerializer,
        responses={200: ViajeDetalleSerializer, 409: CONFLICTO},
        description=(
            "El despachador confirma el conductor (RN-02): la reserva pasa de SOLICITADO a ASIGNADO, "
            "queda la ASIGNACION y la app del conductor recibe el aviso. Tiene 60 s para responder "
            "(RN-04, HU-15)."
        ),
    )
    @action(detail=True, methods=["post"])
    def asignar(self, request, pk=None):
        viaje = self.get_object()
        entrada = AsignarSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        asignacion.asignar(viaje, entrada.validated_data["conductor"], usuario=request.user)
        return Response(ViajeDetalleSerializer(self.get_queryset().get(pk=viaje.pk)).data)
