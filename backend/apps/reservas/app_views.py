"""Respuesta del conductor a un viaje asignado, desde la app (HU-15)."""

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.comun.permisos import con_roles
from apps.cuentas.models import Rol

from . import asignacion as servicio
from . import ejecucion
from .models import MONTO_MAXIMO, MetodoPago


class RespuestaAsignacionSerializer(serializers.Serializer):
    asignacion = serializers.IntegerField()
    viaje = serializers.IntegerField()
    resultado = serializers.CharField()
    estado_viaje = serializers.CharField()


CONFLICTO = OpenApiResponse(
    description="`asignacion_no_permitida`: ya respondida o pasaron los 60 s (RN-04)."
)


class _Responder(APIView):
    permission_classes = [con_roles(Rol.CONDUCTOR)]
    aceptar = True

    def post(self, request, pk):
        asignacion = servicio.responder(pk, usuario=request.user, aceptar=self.aceptar)
        asignacion.viaje.refresh_from_db()
        return Response(
            {
                "asignacion": asignacion.pk,
                "viaje": asignacion.viaje_id,
                "resultado": asignacion.resultado,
                "estado_viaje": asignacion.viaje.estado,
            }
        )


class AceptarView(_Responder):
    aceptar = True

    @extend_schema(
        tags=["app"],
        summary="Aceptar el viaje asignado",
        request=None,
        responses={200: RespuestaAsignacionSerializer, 409: CONFLICTO},
        description="Dentro de los 60 s: el viaje queda ACEPTADO y el conductor En viaje.",
    )
    def post(self, request, pk):
        return super().post(request, pk)


class RechazarView(_Responder):
    aceptar = False

    @extend_schema(
        tags=["app"],
        summary="Rechazar el viaje asignado",
        request=None,
        responses={200: RespuestaAsignacionSerializer, 409: CONFLICTO},
        description="La reserva vuelve a SOLICITADO para reasignarla (RN-04).",
    )
    def post(self, request, pk):
        return super().post(request, pk)


# --- Ejecución del viaje (HU-16) ---


class EstadoViajeSerializer(serializers.Serializer):
    viaje = serializers.IntegerField()
    estado = serializers.CharField()


class RecargoConductorSerializer(serializers.Serializer):
    recargo = serializers.IntegerField()
    cantidad = serializers.IntegerField(min_value=0, required=False)
    monto = serializers.IntegerField(min_value=0, max_value=MONTO_MAXIMO, required=False)


class FinalizarSerializer(serializers.Serializer):
    metodo = serializers.ChoiceField(choices=MetodoPago.choices)
    monto = serializers.IntegerField(min_value=0, max_value=MONTO_MAXIMO, help_text="Monto cobrado en CLP")
    # CC-28 (HU-83): motivo si cobra otro monto, recargos del conductor, peajes de costo real y comprobante.
    motivo = serializers.CharField(max_length=200, required=False, allow_blank=True)
    recargos = RecargoConductorSerializer(many=True, required=False)
    peajes_reales = serializers.IntegerField(
        min_value=0, max_value=MONTO_MAXIMO, required=False, allow_null=True
    )
    comprobante = serializers.CharField(max_length=200, required=False, allow_null=True, allow_blank=True)


class AjusteEnEsperaRespuestaSerializer(serializers.Serializer):
    code = serializers.CharField(help_text="`ajuste_pendiente`")
    detail = serializers.CharField()
    linea = serializers.IntegerField()
    espera_hasta = serializers.DateTimeField(help_text="Desde esta hora se puede finalizar sin la aprobación")


class ComprobanteSerializer(serializers.Serializer):
    archivo = serializers.ImageField(help_text="Foto JPG, PNG o WebP, hasta 5 MB")


class ComprobanteGuardadoSerializer(serializers.Serializer):
    comprobante = serializers.CharField()


ESTADO_NO_PERMITIDO = OpenApiResponse(
    description="`estado_no_permitido`: el viaje no está en el estado previo."
)


def _respuesta(viaje):
    return Response({"viaje": viaje.pk, "estado": viaje.estado})


class _VistaViaje(APIView):
    permission_classes = [con_roles(Rol.CONDUCTOR)]


class EnCaminoView(_VistaViaje):
    @extend_schema(
        tags=["app"],
        summary="Salir hacia el punto de recogida (EN_CAMINO)",
        request=None,
        responses={200: EstadoViajeSerializer, 409: ESTADO_NO_PERMITIDO},
    )
    def post(self, request, pk):
        return _respuesta(ejecucion.en_camino(pk, usuario=request.user))


class ABordoView(_VistaViaje):
    @extend_schema(
        tags=["app"],
        summary="Indicar que el pasajero subió (PASAJERO_A_BORDO)",
        request=None,
        responses={200: EstadoViajeSerializer, 409: ESTADO_NO_PERMITIDO},
        description="Desde EN_ZONA. Desde EN_CAMINO (la geocerca no lo marcó), registra antes EN_ZONA con "
        "actor CONDUCTOR (DC-17).",
    )
    def post(self, request, pk):
        return _respuesta(ejecucion.pasajero_a_bordo(pk, usuario=request.user))


class FinalizarView(_VistaViaje):
    @extend_schema(
        tags=["app"],
        summary="Finalizar el viaje con el pago (RN-10)",
        request=FinalizarSerializer,
        responses={200: EstadoViajeSerializer, 409: AjusteEnEsperaRespuestaSerializer},
        description="Método y monto obligatorios. El conductor queda Disponible. CC-28: con tarifa, el monto "
        "se valida contra la política de cobro; un ajuste sobre el tope responde 409 `ajuste_pendiente` "
        "hasta que el despacho lo resuelva o venza la espera.",
    )
    def post(self, request, pk):
        from .cotizacion import AjustePendiente, Extra

        entrada = FinalizarSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        datos = dict(entrada.validated_data)
        datos["recargos"] = [
            Extra(r["recargo"], r.get("cantidad"), r.get("monto")) for r in datos.get("recargos", [])
        ]
        datos["motivo"] = (datos.get("motivo") or "").strip() or None
        datos["comprobante"] = datos.get("comprobante") or None
        try:
            return _respuesta(ejecucion.finalizar(pk, usuario=request.user, **datos))
        except AjustePendiente as pendiente:
            return Response(
                {
                    "code": "ajuste_pendiente",
                    "detail": "El ajuste espera la aprobación del despacho.",
                    "linea": pendiente.linea.pk,
                    "espera_hasta": pendiente.espera_hasta,
                },
                status=409,
            )


class PrecioFinalSerializer(serializers.Serializer):
    cobro = serializers.DictField(
        allow_null=True, help_text="El cobro como en el viaje activo (null sin tarifa)"
    )


class PrecioFinalView(_VistaViaje):
    """CC-28 (HU-86): con los km del GPS el precio se fija al terminar. El conductor lo pide al llegar al
    destino para saber cuánto cobrar; después ya no cambia (RN-22)."""

    @extend_schema(
        tags=["app"],
        summary="Calcular el precio final con el recorrido",
        request=None,
        responses={200: PrecioFinalSerializer},
    )
    def post(self, request, pk):
        from django.db import transaction

        from apps.reservas.models import CotizacionViaje, Viaje

        from .cotizacion import fijar_al_terminar, para_la_app

        with transaction.atomic():
            viaje = Viaje.objects.select_for_update().filter(pk=pk, conductor__usuario=request.user).first()
            if viaje is None or viaje.estado != "PASAJERO_A_BORDO":
                return Response({"detail": "No encontrado."}, status=404)
            cotizacion = CotizacionViaje.objects.filter(viaje=viaje).first()
            if cotizacion is not None:
                fijar_al_terminar(viaje, cotizacion)
        return Response({"cobro": para_la_app(viaje)})


class ComprobanteView(_VistaViaje):
    """CC-28 (HU-83, DC-100): la foto del comprobante de un peaje o un ajuste, antes de finalizar."""

    parser_classes = [MultiPartParser]

    @extend_schema(
        tags=["app"],
        summary="Subir la foto de un comprobante",
        request={"multipart/form-data": ComprobanteSerializer},
        responses={201: ComprobanteGuardadoSerializer},
    )
    def post(self, request, pk):
        from apps.reservas.models import Viaje

        from .cotizacion import guardar_comprobante

        viaje = Viaje.objects.filter(pk=pk, conductor__usuario=request.user).first()
        if viaje is None or viaje.estado != "PASAJERO_A_BORDO":
            return Response({"detail": "No encontrado."}, status=404)
        archivo = request.FILES.get("archivo")
        if archivo is None:
            raise serializers.ValidationError({"archivo": ["Adjunta la foto del comprobante."]})
        return Response({"comprobante": guardar_comprobante(viaje, archivo)}, status=201)
