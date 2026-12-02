"""HU-31 (CC-12): API del panel para turnos y cierre de caja. Solo administrador (RN-13: su empresa)."""

from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema, extend_schema_field
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.comun.permisos import con_modulo
from apps.cuentas.models import Modulo

from . import turnos
from .models import CierreCaja, Turno

# HU-75 (DC-79): módulo Cierre de caja.
CON_CAJA = [con_modulo(Modulo.CAJA)]
CONFLICTO = OpenApiResponse(
    description="`turno_abierto`, `cierre_repetido`, `viaje_en_ejecucion`, `ajustes_pendientes` o "
    "`viajes_sin_km` (cierre de caja); `en_viaje` o `sin_turno` (cierre administrativo)."
)


class AjusteDelTurnoSerializer(serializers.Serializer):
    viaje = serializers.IntegerField()
    linea = serializers.IntegerField()
    concepto = serializers.CharField()
    monto = serializers.IntegerField()
    aplicado_por = serializers.CharField()
    tiene_comprobante = serializers.BooleanField()


class CajaTarifaSerializer(serializers.Serializer):
    """CC-28 (HU-87): el turno contra la tarifa (todo en CLP; 0 si ningún viaje tiene tarifa)."""

    con_tarifa = serializers.IntegerField(help_text="Viajes finalizados con precio de la tarifa")
    segun_tarifa = serializers.IntegerField(help_text="Precio sin peajes, con los recargos del conductor")
    peajes_pasajero = serializers.IntegerField(help_text="Peajes que pagaron los pasajeros")
    debia_cobrar = serializers.IntegerField()
    debia_efectivo = serializers.IntegerField(help_text="Lo que debía cobrarse en efectivo, con los ajustes")
    cobrado_con_tarifa = serializers.IntegerField()
    ajustes = serializers.IntegerField(help_text="Ajustes aplicados (con motivo), con signo")
    diferencia_tarifa = serializers.IntegerField(help_text="Cobrado menos lo que debía cobrarse")
    sin_motivo = serializers.IntegerField(help_text="La parte de la diferencia que no explica ningún ajuste")
    reembolso_peajes = serializers.IntegerField(help_text="Peajes que pagó el conductor y paga la empresa")
    reembolso = serializers.ChoiceField(choices=["DESCUENTO_EN_CAJA", "PAGO_APARTE", "NO_APLICA"])
    ajustes_pendientes = serializers.IntegerField(help_text="Bloquean el cierre (DC-98)")
    viajes_sin_km = serializers.IntegerField(help_text="Viajes por calcular: bloquean el cierre")
    ajustes_detalle = AjusteDelTurnoSerializer(many=True)


class CierreCajaSerializer(serializers.ModelSerializer):
    responsable = serializers.CharField(source="responsable.nombre")

    class Meta:
        model = CierreCaja
        fields = [
            "id",
            "monto_registrado",
            "monto_rendido",
            "diferencia",
            "debia_cobrar",
            "diferencia_tarifa",
            "reembolso_peajes",
            "observacion",
            "responsable",
            "fecha_cierre",
        ]


class TurnoSerializer(serializers.ModelSerializer):
    conductor = serializers.CharField(source="conductor.usuario.nombre")
    conductor_id = serializers.IntegerField()
    patente = serializers.CharField(source="vehiculo.patente", allow_null=True, default=None)
    cierre_caja = CierreCajaSerializer(allow_null=True, default=None)

    class Meta:
        model = Turno
        fields = [
            "id",
            "conductor_id",
            "conductor",
            "patente",
            "hora_inicio",
            "hora_termino",
            "motivo_termino",
            "cierre_caja",
        ]


class TurnoPorCerrarSerializer(TurnoSerializer):
    efectivo_registrado = serializers.IntegerField(
        source="efectivo", help_text="Efectivo de PAGO_VIAJE del turno"
    )
    viajes_finalizados = serializers.IntegerField()
    con_viaje_en_ejecucion = serializers.BooleanField(help_text="Si es true, aún no se puede cerrar la caja")
    tarifa = serializers.SerializerMethodField(help_text="CC-28 (HU-87): el turno contra la tarifa")

    class Meta(TurnoSerializer.Meta):
        fields = [f for f in TurnoSerializer.Meta.fields if f != "cierre_caja"] + [
            "efectivo_registrado",
            "viajes_finalizados",
            "con_viaje_en_ejecucion",
            "tarifa",
        ]

    @extend_schema_field(CajaTarifaSerializer)
    def get_tarifa(self, turno):
        from . import caja_tarifa

        return caja_tarifa.resumen(turno.pk)


class CerrarCajaSerializer(serializers.Serializer):
    monto_rendido = serializers.IntegerField(
        min_value=0, max_value=50_000_000, help_text="Efectivo rendido (CLP)"
    )
    observacion = serializers.CharField(
        max_length=200,
        required=False,
        allow_blank=True,
        allow_null=True,
        help_text="Obligatoria si lo rendido no coincide con lo registrado.",
    )


class TurnosPorCerrarView(APIView):
    permission_classes = CON_CAJA

    @extend_schema(
        tags=["turnos"],
        summary="Turnos terminados sin cierre de caja",
        responses=TurnoPorCerrarSerializer(many=True),
    )
    def get(self, request):
        return Response(TurnoPorCerrarSerializer(turnos.por_cerrar(request.user.empresa_id), many=True).data)


class TurnosView(APIView):
    permission_classes = CON_CAJA

    @extend_schema(
        tags=["turnos"],
        summary="Historial de turnos de un conductor",
        parameters=[OpenApiParameter("conductor", int, required=True)],
        responses=TurnoSerializer(many=True),
    )
    def get(self, request):
        conductor = serializers.IntegerField().run_validation(request.query_params.get("conductor"))
        consulta = (
            Turno.objects.filter(
                conductor_id=conductor, conductor__usuario__empresa_id=request.user.empresa_id
            )
            .select_related("conductor__usuario", "vehiculo", "cierre_caja__responsable")
            .order_by("-hora_inicio", "-id")[:100]
        )
        return Response(TurnoSerializer(consulta, many=True).data)


class CierreCajaView(APIView):
    permission_classes = CON_CAJA

    @extend_schema(
        tags=["turnos"],
        summary="Cerrar la caja de un turno terminado (CP-36)",
        request=CerrarCajaSerializer,
        responses={
            201: CierreCajaSerializer,
            400: OpenApiResponse(description="Falta la observación"),
            409: CONFLICTO,
        },
        description="Fija el efectivo registrado de los viajes del turno, calcula diferencia = rendido - "
        "registrado y lo deja en AUDITORIA (`CIERRE_CAJA`). Uno por turno.",
    )
    def post(self, request, pk):
        datos = CerrarCajaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        cierre = turnos.cerrar_caja(
            pk,
            empresa_id=request.user.empresa_id,
            monto_rendido=datos.validated_data["monto_rendido"],
            observacion=datos.validated_data.get("observacion"),
            usuario=request.user,
        )
        return Response(CierreCajaSerializer(cierre).data, status=status.HTTP_201_CREATED)
