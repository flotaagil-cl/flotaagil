"""HU-01: indicadores del panel. Los números salen de aquí; /ws/indicadores/ solo avisa que cambiaron.

Reservas del día: por fecha de recogida en hora de Chile, igual que el atajo «Reservas de hoy» del listado.
Vehículos en línea (DC-28): activos y declarados por un conductor en turno, con su cuenta activa. Quedan «sin
señal» si su última posición tiene más de POSICION_CONFIABLE_SEGUNDOS o no tienen ninguna, como en HU-02.
"""

from datetime import timedelta

from django.conf import settings
from django.db.models import Count, OuterRef, Subquery
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.comun.permisos import con_roles
from apps.cuentas.models import Rol
from apps.flota.models import Conductor, PosicionGps, Vehiculo
from apps.flota.tiempo_real import EN_TURNO

from .models import EstadoViaje, Viaje


class ReservasPorEstadoSerializer(serializers.Serializer):
    estado = serializers.ChoiceField(choices=EstadoViaje.choices)
    cantidad = serializers.IntegerField()


class IndicadoresReservasSerializer(serializers.Serializer):
    total = serializers.IntegerField()
    por_estado = ReservasPorEstadoSerializer(many=True, help_text="Todos los estados, también en cero")


class IndicadoresVehiculosSerializer(serializers.Serializer):
    en_linea = serializers.IntegerField(help_text="Con señal más sin señal")
    en_linea_con_senal = serializers.IntegerField()
    en_linea_sin_senal = serializers.IntegerField(help_text="Sin posición hace más de 60 s, o sin ninguna")
    fuera_de_linea = serializers.IntegerField()


class IndicadoresVuelosSerializer(serializers.Serializer):
    total = serializers.IntegerField(
        help_text="Viajes de aeropuerto del día (llegadas y salidas, sin canceladas)"
    )
    con_alerta = serializers.IntegerField(
        help_text="Vuelos del día demorados, cancelados, con propuesta o alerta pendiente"
    )


class IndicadoresSerializer(serializers.Serializer):
    fecha = serializers.DateField(help_text="Hoy, en hora de Chile")
    sin_confirmar = serializers.IntegerField(
        help_text="CC-22: reservas pendientes con el plazo vencido, de cualquier fecha (alerta del panel)"
    )
    reservas = IndicadoresReservasSerializer()
    vehiculos = IndicadoresVehiculosSerializer()
    vuelos = IndicadoresVuelosSerializer()
    convenios_en_revision = serializers.IntegerField(
        help_text="Convenios corporativos pendientes de aprobar o rechazar"
    )
    turnos_por_cerrar = serializers.IntegerField(help_text="Turnos terminados pendientes de cierre de caja")


def calcular(empresa_id: int) -> dict:
    hoy = timezone.localdate()
    conteos = dict(
        Viaje.objects.filter(empresa_id=empresa_id, recogida_en__date=hoy)
        .order_by()
        .values_list("estado")
        .annotate(n=Count("pk"))
    )
    activos = Vehiculo.objects.filter(empresa_id=empresa_id, activo=True).count()
    ultima = PosicionGps.objects.filter(conductor=OuterRef("pk")).order_by("-registrada_en")
    en_linea = dict(
        Conductor.objects.filter(
            usuario__empresa_id=empresa_id,
            usuario__activo=True,
            estado__in=EN_TURNO,
            vehiculo_activo__activo=True,
        )
        .annotate(ultima=Subquery(ultima.values("registrada_en")[:1]))
        .values_list("vehiculo_activo", "ultima")
    )
    limite = timezone.now() - timedelta(seconds=settings.POSICION_CONFIABLE_SEGUNDOS)
    con_senal = sum(1 for instante in en_linea.values() if instante is not None and instante >= limite)
    from apps.aeropuerto.informacion import vuelos_del_dia
    from apps.aeropuerto.models import AlertaVuelo, EstadoVuelo
    from apps.convenios.models import Convenio, EstadoConvenio
    from apps.flota.models import Turno

    from .expiracion import sin_confirmar
    from .models import Sentido

    viajes_vuelo = list(vuelos_del_dia(empresa_id, hoy).select_related("vuelo"))
    alertas_abiertas = (
        set(
            AlertaVuelo.objects.filter(
                empresa_id=empresa_id,
                atendida_en__isnull=True,
                viaje_id__in=[v.pk for v in viajes_vuelo],
            ).values_list("viaje_id", flat=True)
        )
        if viajes_vuelo
        else set()
    )
    vuelos_con_alerta = sum(
        1
        for v in viajes_vuelo
        if v.pk in alertas_abiertas
        or (
            v.sentido == Sentido.DESDE_AEROPUERTO
            and v.vuelo is not None
            and (
                v.vuelo.estado_vuelo in (EstadoVuelo.DEMORADO, EstadoVuelo.CANCELADO, EstadoVuelo.DESVIADO)
                or v.vuelo.recogida_propuesta is not None
            )
        )
    )
    convenios_en_revision = Convenio.objects.filter(
        empresa_id=empresa_id, estado=EstadoConvenio.EN_REVISION
    ).count()
    turnos_por_cerrar = Turno.objects.filter(
        conductor__usuario__empresa_id=empresa_id,
        hora_termino__isnull=False,
        cierre_caja__isnull=True,
    ).count()

    return {
        "fecha": hoy,
        "sin_confirmar": sin_confirmar(Viaje.objects.filter(empresa_id=empresa_id)).count(),
        "reservas": {
            "total": sum(conteos.values()),
            "por_estado": [{"estado": e, "cantidad": conteos.get(e, 0)} for e in EstadoViaje.values],
        },
        "vehiculos": {
            "en_linea": len(en_linea),
            "en_linea_con_senal": con_senal,
            "en_linea_sin_senal": len(en_linea) - con_senal,
            "fuera_de_linea": activos - len(en_linea),
        },
        "vuelos": {
            "total": len(viajes_vuelo),
            "con_alerta": vuelos_con_alerta,
        },
        "convenios_en_revision": convenios_en_revision,
        "turnos_por_cerrar": turnos_por_cerrar,
    }


class IndicadoresView(APIView):
    permission_classes = [con_roles(Rol.ADMINISTRADOR, Rol.DESPACHADOR)]

    @extend_schema(
        tags=["indicadores"],
        summary="Reservas del día por estado, flota, vuelos de hoy y contadores de gestión",
        responses=IndicadoresSerializer,
    )
    def get(self, request):
        from apps.aeropuerto.demo import asegurar_vuelos_demo_vigentes

        asegurar_vuelos_demo_vigentes(request.user.empresa)
        return Response(IndicadoresSerializer(calcular(request.user.empresa_id)).data)
