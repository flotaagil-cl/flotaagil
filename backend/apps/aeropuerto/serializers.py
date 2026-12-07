from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.integraciones.vuelos import designador
from apps.reservas.models import EstadoViaje

from .models import AlertaVuelo, Vuelo


class AlertaVueloSerializer(serializers.ModelSerializer):
    atendida_por = serializers.CharField(
        source="atendida_por.nombre", default=None, allow_null=True, read_only=True
    )
    viaje_ids = serializers.SerializerMethodField(
        help_text="Reservas de la empresa afectadas por este vuelo el mismo día operativo, ordenadas por ID."
    )

    class Meta:
        model = AlertaVuelo
        fields = [
            "id",
            "viaje",
            "viaje_ids",
            "numero_vuelo",
            "tipo",
            "detalle",
            "eta",
            "creada_en",
            "atendida_en",
            "atendida_por",
        ]
        read_only_fields = fields

    @extend_schema_field(serializers.ListField(child=serializers.IntegerField()))
    def get_viaje_ids(self, alerta: AlertaVuelo) -> list[int]:
        vuelo = getattr(alerta.viaje, "vuelo", None)
        ident = designador(alerta.numero_vuelo)
        if vuelo is None or designador(vuelo.numero) != ident:
            return [alerta.viaje_id]
        candidatos = (
            Vuelo.objects.filter(viaje__empresa_id=alerta.empresa_id, fecha=vuelo.fecha)
            .exclude(viaje__estado=EstadoViaje.CANCELADO)
            .values_list("viaje_id", "numero")
        )
        ids = {viaje_id for viaje_id, num in candidatos if designador(num) == ident}
        ids.add(alerta.viaje_id)
        return sorted(ids)
