"""CC-28 (HU-83): el precio del viaje en el panel. El desglose, el precio manual, los ajustes del conductor
que esperan aprobación y la foto de sus comprobantes. Todo limitado a la empresa del usuario (RN-13)."""

import mimetypes

from django.core.files.storage import default_storage
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, extend_schema_field
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.comun.permisos import con_modulo
from apps.cuentas.models import Modulo

from . import cotizacion as servicio
from .models import MONTO_MAXIMO, CotizacionViaje, EstadoLinea, LineaCobro, TipoLinea, Viaje


class LineaCobroSerializer(serializers.ModelSerializer):
    resuelto_por = serializers.CharField(source="resuelto_por.nombre", allow_null=True, read_only=True)
    tiene_comprobante = serializers.SerializerMethodField()

    class Meta:
        model = LineaCobro
        fields = [
            "id",
            "tipo",
            "concepto",
            "cantidad",
            "monto",
            "aplicado_por",
            "visible_pasajero",
            "motivo",
            "estado",
            "tiene_comprobante",
            "resuelto_por",
            "resuelto_en",
            "motivo_resolucion",
            "creado_en",
        ]

    def get_tiene_comprobante(self, linea) -> bool:
        return bool(linea.comprobante)


class CotizacionViajeSerializer(serializers.ModelSerializer):
    version = serializers.IntegerField(source="version.numero", allow_null=True, read_only=True)
    lineas = LineaCobroSerializer(many=True, read_only=True)
    cobro_esperado = serializers.SerializerMethodField(
        help_text="Total más recargos y peajes del conductor y ajustes aplicados"
    )

    class Meta:
        model = CotizacionViaje
        exclude = ["viaje", "motivos_ajuste", "espera_aprobacion_min"]

    def get_cobro_esperado(self, cotizacion) -> int:
        return servicio._cobro_esperado(cotizacion)


class RespuestaCotizacionSerializer(serializers.Serializer):
    cotizacion = CotizacionViajeSerializer(allow_null=True, help_text="null si se tomó sin tarifa vigente")


class PrecioManualSerializer(serializers.Serializer):
    monto = serializers.IntegerField(min_value=0, max_value=MONTO_MAXIMO)
    motivo = serializers.CharField(max_length=200)

    def validate_motivo(self, valor):
        if not valor.strip():
            raise serializers.ValidationError("Indica el motivo.")
        return valor.strip()


class ResolverAjusteSerializer(serializers.Serializer):
    aprobar = serializers.BooleanField()
    motivo = serializers.CharField(max_length=200, required=False, allow_blank=True)


class AjustePendienteSerializer(LineaCobroSerializer):
    viaje = serializers.IntegerField(source="cotizacion.viaje_id", read_only=True)
    conductor = serializers.SerializerMethodField()
    total_calculado = serializers.IntegerField(source="cotizacion.total_calculado", read_only=True)

    class Meta(LineaCobroSerializer.Meta):
        fields = [*LineaCobroSerializer.Meta.fields, "viaje", "conductor", "total_calculado"]

    @extend_schema_field(OpenApiTypes.STR)
    def get_conductor(self, linea):
        conductor = linea.cotizacion.viaje.conductor
        return conductor.usuario.nombre if conductor else None


def _viaje(request, pk) -> Viaje:
    return get_object_or_404(Viaje, pk=pk, empresa_id=request.user.empresa_id)


def _respuesta(viaje_id):
    cotizacion = (
        CotizacionViaje.objects.select_related("version")
        .prefetch_related("lineas__resuelto_por")
        .filter(viaje_id=viaje_id)
        .first()
    )
    return Response({"cotizacion": CotizacionViajeSerializer(cotizacion).data if cotizacion else None})


class CotizacionView(APIView):
    permission_classes = [con_modulo(Modulo.RESERVAS)]

    @extend_schema(
        tags=["tarifas"], summary="Precio del viaje con su desglose", responses=RespuestaCotizacionSerializer
    )
    def get(self, request, pk):
        return _respuesta(_viaje(request, pk).pk)


class PrecioManualView(APIView):
    """DC-93: el administrador o un despachador con el módulo Tarifas fija el precio a mano, con motivo."""

    permission_classes = [con_modulo(Modulo.TARIFAS)]

    @extend_schema(
        tags=["tarifas"],
        summary="Fijar el precio a mano",
        request=PrecioManualSerializer,
        responses=RespuestaCotizacionSerializer,
        description="Si el precio ya estaba fijo, la diferencia queda como corrección. Queda en auditoría.",
    )
    def post(self, request, pk):
        viaje = _viaje(request, pk)
        entrada = PrecioManualSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        servicio.precio_manual(viaje, usuario=request.user, **entrada.validated_data)
        return _respuesta(viaje.pk)


class ResolverAjusteView(APIView):
    """DC-98: el despacho aprueba o rechaza (con motivo) el ajuste del conductor que supera el tope."""

    permission_classes = [con_modulo(Modulo.RESERVAS)]

    @extend_schema(
        tags=["tarifas"],
        summary="Aprobar o rechazar un ajuste del conductor",
        request=ResolverAjusteSerializer,
        responses=RespuestaCotizacionSerializer,
    )
    def post(self, request, pk, linea):
        viaje = _viaje(request, pk)
        ajuste = get_object_or_404(LineaCobro, pk=linea, cotizacion__viaje=viaje)
        entrada = ResolverAjusteSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        servicio.resolver_ajuste(ajuste, usuario=request.user, **entrada.validated_data)
        return _respuesta(viaje.pk)


class AjustesPendientesView(APIView):
    permission_classes = [con_modulo(Modulo.RESERVAS)]

    @extend_schema(
        tags=["tarifas"],
        summary="Ajustes y peajes que esperan aprobación",
        responses=AjustePendienteSerializer(many=True),
    )
    def get(self, request):
        lineas = (
            LineaCobro.objects.filter(
                cotizacion__viaje__empresa_id=request.user.empresa_id,
                estado=EstadoLinea.PENDIENTE_APROBACION,
                tipo__in=(TipoLinea.AJUSTE, TipoLinea.PEAJE),
            )
            .select_related("cotizacion__viaje__conductor__usuario", "resuelto_por")
            .order_by("creado_en")
        )
        return Response(AjustePendienteSerializer(lineas, many=True).data)


class ComprobanteLineaView(APIView):
    # HU-87: también desde el cierre de caja.
    permission_classes = [con_modulo(Modulo.RESERVAS, Modulo.CAJA)]

    @extend_schema(
        tags=["tarifas"],
        summary="Foto del comprobante de una línea",
        responses={(200, "image/*"): OpenApiTypes.BINARY},
    )
    def get(self, request, pk, linea):
        viaje = _viaje(request, pk)
        ruta = (
            LineaCobro.objects.filter(pk=linea, cotizacion__viaje=viaje)
            .exclude(comprobante__isnull=True)
            .values_list("comprobante", flat=True)
            .first()
        )
        if not ruta or not ruta.startswith(f"comprobantes/{viaje.empresa_id}/{viaje.pk}/"):
            raise Http404
        try:
            archivo = default_storage.open(ruta, "rb")
        except FileNotFoundError as error:
            raise Http404 from error
        tipo = mimetypes.guess_type(ruta)[0] or "application/octet-stream"
        respuesta = FileResponse(archivo, content_type=tipo)
        respuesta["Cache-Control"] = "private, max-age=300"
        return respuesta
