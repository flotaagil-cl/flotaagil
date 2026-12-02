"""CC-28 (HU-81): entrada y salida de la API de tarifas. Errores en español y por campo."""

from rest_framework import serializers

from apps.aeropuerto.models import Geocerca
from apps.flota.models import CategoriaVehiculo

from . import versiones
from .condiciones import errores_condiciones, errores_formula
from .models import (
    AplicaRecargo,
    Comuna,
    FeriadoEmpresa,
    FranjaPeaje,
    ModoPeajes,
    PoliticaCobro,
    PoliticaPeajes,
    Portico,
    PrecioFijo,
    Recargo,
    Regla,
    TipoRecargo,
    TipoZona,
    TramoPeaje,
    VersionTarifa,
    Zona,
)


class ComunaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Comuna
        fields = ["codigo", "nombre", "region"]


class _DeLaVersion(serializers.ModelSerializer):
    """Los serializadores de contenido reciben la versión en el contexto y limitan las relaciones a ella."""

    @property
    def version(self) -> VersionTarifa:
        return self.context["version"]

    @property
    def empresa_id(self) -> int:
        return self.version.empresa_id

    def _relacion(self, nombre: str, queryset) -> None:
        campo = self.fields[nombre]
        destino = campo.child_relation if isinstance(campo, serializers.ManyRelatedField) else campo
        destino.queryset = queryset

    def _nombre_unico(self, modelo, nombre: str) -> None:
        otros = modelo.objects.filter(version=self.version, nombre__iexact=nombre)
        if self.instance is not None:
            otros = otros.exclude(pk=self.instance.pk)
        if otros.exists():
            raise serializers.ValidationError({"nombre": ["Ya existe uno con ese nombre en la tarifa."]})


class ZonaSerializer(_DeLaVersion):
    comunas = serializers.SlugRelatedField(
        slug_field="codigo", many=True, queryset=Comuna.objects.all(), required=False, help_text="Códigos CUT"
    )
    geocerca = serializers.PrimaryKeyRelatedField(
        queryset=Geocerca.objects.none(), allow_null=True, required=False
    )

    class Meta:
        model = Zona
        fields = ["id", "nombre", "tipo", "comunas", "geocerca"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if "version" in self.context:
            self._relacion("geocerca", Geocerca.objects.filter(empresa_id=self.empresa_id))

    def validate(self, datos):
        nombre = datos.get("nombre", getattr(self.instance, "nombre", ""))
        tipo = datos.get("tipo", getattr(self.instance, "tipo", None))
        comunas = datos.get("comunas", None if self.instance is None else list(self.instance.comunas.all()))
        geocerca = datos.get("geocerca", getattr(self.instance, "geocerca", None))
        self._nombre_unico(Zona, nombre)
        if tipo == TipoZona.COMUNAS:
            if not comunas:
                raise serializers.ValidationError({"comunas": ["Elige al menos una comuna."]})
            if geocerca is not None:
                raise serializers.ValidationError({"geocerca": ["Una zona por comunas no lleva área."]})
        elif tipo == TipoZona.AREA:
            if geocerca is None:
                raise serializers.ValidationError({"geocerca": ["Elige el área (geocerca) de la zona."]})
            datos["comunas"] = []
        return datos


def _nombre_lugar(comuna, zona) -> str:
    return comuna.nombre if comuna else f"Zona {zona.nombre}"


class PrecioFijoSerializer(_DeLaVersion):
    origen_comuna = serializers.SlugRelatedField(
        slug_field="codigo", queryset=Comuna.objects.all(), allow_null=True, required=False
    )
    destino_comuna = serializers.SlugRelatedField(
        slug_field="codigo", queryset=Comuna.objects.all(), allow_null=True, required=False
    )
    origen_zona = serializers.PrimaryKeyRelatedField(
        queryset=Zona.objects.none(), allow_null=True, required=False
    )
    destino_zona = serializers.PrimaryKeyRelatedField(
        queryset=Zona.objects.none(), allow_null=True, required=False
    )
    categoria = serializers.PrimaryKeyRelatedField(
        queryset=CategoriaVehiculo.objects.none(),
        allow_null=True,
        required=False,
        help_text="Vacía = «Todos»",
    )
    recargos = serializers.PrimaryKeyRelatedField(many=True, queryset=Recargo.objects.none(), required=False)
    origen_nombre = serializers.SerializerMethodField()
    destino_nombre = serializers.SerializerMethodField()

    class Meta:
        model = PrecioFijo
        fields = [
            "id",
            "origen_comuna",
            "origen_zona",
            "origen_nombre",
            "destino_comuna",
            "destino_zona",
            "destino_nombre",
            "precio",
            "ambos_sentidos",
            "categoria",
            "recargos",
        ]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if "version" in self.context:
            zonas = Zona.objects.filter(version=self.version)
            self._relacion("origen_zona", zonas)
            self._relacion("destino_zona", zonas)
            self._relacion("categoria", CategoriaVehiculo.objects.filter(empresa_id=self.empresa_id))
            self._relacion("recargos", Recargo.objects.filter(version=self.version))

    def get_origen_nombre(self, precio) -> str:
        return _nombre_lugar(precio.origen_comuna, precio.origen_zona)

    def get_destino_nombre(self, precio) -> str:
        return _nombre_lugar(precio.destino_comuna, precio.destino_zona)

    def validate(self, datos):
        actual = {
            campo: datos.get(campo, getattr(self.instance, campo, None))
            for campo in ("origen_comuna", "origen_zona", "destino_comuna", "destino_zona", "categoria")
        }
        for lado in ("origen", "destino"):
            if (actual[f"{lado}_comuna"] is None) == (actual[f"{lado}_zona"] is None):
                raise serializers.ValidationError({lado: ["Elige una comuna o una zona."]})
        repetido = PrecioFijo.objects.filter(version=self.version, **actual)
        if self.instance is not None:
            repetido = repetido.exclude(pk=self.instance.pk)
        if repetido.exists():
            raise serializers.ValidationError({"precio": ["Ya hay un precio para esa ruta y ese vehículo."]})
        return datos


class _ConCondiciones(_DeLaVersion):
    def _revisar(self, campo: str, valor, errores_de):
        errores = errores_de(valor, versiones.contexto(self.version))
        if errores:
            raise serializers.ValidationError({campo: errores})


class RecargoSerializer(_ConCondiciones):
    class Meta:
        model = Recargo
        fields = [
            "id",
            "nombre",
            "tipo",
            "valor",
            "unidad",
            "cantidad_incluida",
            "aplica",
            "condiciones",
            "tope",
            "visible_pasajero",
            "requiere_comprobante",
            "activo",
            "orden",
        ]

    def validate(self, datos):
        def valor_de(campo, defecto=None):
            return datos.get(campo, getattr(self.instance, campo, defecto))

        self._nombre_unico(Recargo, valor_de("nombre", ""))
        tipo, aplica = valor_de("tipo"), valor_de("aplica")
        if tipo == TipoRecargo.POR_UNIDAD and not valor_de("unidad"):
            raise serializers.ValidationError({"unidad": ["Indica qué se cuenta: maletas o pasajeros."]})
        if tipo == TipoRecargo.PORCENTAJE and valor_de("valor", 0) > 1000:
            raise serializers.ValidationError({"valor": ["El porcentaje no puede superar 1000."]})
        if tipo == TipoRecargo.COSTO_REAL and aplica == AplicaRecargo.AUTOMATICO:
            raise serializers.ValidationError({"aplica": ["Un costo real lo ingresa quien lo aplica."]})
        condiciones = valor_de("condiciones", [])
        if aplica == AplicaRecargo.AUTOMATICO:
            self._revisar("condiciones", condiciones, errores_condiciones)
        elif condiciones:
            raise serializers.ValidationError(
                {"condiciones": ["Solo los recargos automáticos llevan condiciones."]}
            )
        return datos


class ReglaSerializer(_ConCondiciones):
    recargos = serializers.PrimaryKeyRelatedField(many=True, queryset=Recargo.objects.none(), required=False)

    class Meta:
        model = Regla
        fields = [
            "id",
            "orden",
            "nombre",
            "nombre_publico",
            "activa",
            "pasa_sobre_precios_fijos",
            "es_general",
            "vigente_desde",
            "vigente_hasta",
            "condiciones",
            "formula",
            "parametros",
            "minimo",
            "maximo",
            "redondeo",
            "descuento_tipo",
            "descuento_valor",
            "recargos",
        ]
        read_only_fields = ["orden", "es_general"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if "version" in self.context:
            self._relacion("recargos", Recargo.objects.filter(version=self.version))

    def validate(self, datos):
        def valor_de(campo, defecto=None):
            return datos.get(campo, getattr(self.instance, campo, defecto))

        if self.instance is not None and self.instance.es_general:
            for campo, mensaje in (
                ("condiciones", "La regla general no lleva condiciones."),
                ("pasa_sobre_precios_fijos", "La regla general va siempre al final."),
                ("vigente_desde", "La regla general no tiene vigencia."),
                ("vigente_hasta", "La regla general no tiene vigencia."),
            ):
                if datos.get(campo):
                    raise serializers.ValidationError({campo: [mensaje]})
            if datos.get("activa") is False:
                raise serializers.ValidationError({"activa": ["La regla general no se puede desactivar."]})
        self._revisar("condiciones", valor_de("condiciones", []), errores_condiciones)
        formula = valor_de("formula")
        errores = errores_formula(formula, valor_de("parametros", {}), versiones.contexto(self.version))
        if errores:
            raise serializers.ValidationError({"parametros": errores})
        minimo, maximo = valor_de("minimo"), valor_de("maximo")
        if minimo is not None and maximo is not None and minimo > maximo:
            raise serializers.ValidationError({"maximo": ["El máximo no puede ser menor que el mínimo."]})
        desde, hasta = valor_de("vigente_desde"), valor_de("vigente_hasta")
        if desde and hasta and desde > hasta:
            raise serializers.ValidationError({"vigente_hasta": ["La vigencia termina antes de empezar."]})
        if (valor_de("descuento_tipo") is None) != (valor_de("descuento_valor") is None):
            raise serializers.ValidationError(
                {"descuento_valor": ["Indica el tipo y el valor del descuento."]}
            )
        if valor_de("descuento_tipo") == "PORCENTAJE" and valor_de("descuento_valor", 0) > 100:
            raise serializers.ValidationError(
                {"descuento_valor": ["El descuento no puede superar el 100 %."]}
            )
        return datos


class ReordenarSerializer(serializers.Serializer):
    ids = serializers.ListField(
        child=serializers.IntegerField(), help_text="Todas las reglas, sin la general"
    )


class PorticoSerializer(_DeLaVersion):
    class Meta:
        model = Portico
        fields = ["id", "nombre", "valor_normal", "valor_punta", "valor_saturacion"]

    def validate(self, datos):
        self._nombre_unico(Portico, datos.get("nombre", getattr(self.instance, "nombre", "")))
        return datos


class TramoPeajeSerializer(_DeLaVersion):
    zona_a = serializers.PrimaryKeyRelatedField(queryset=Zona.objects.none())
    zona_b = serializers.PrimaryKeyRelatedField(queryset=Zona.objects.none())
    porticos = serializers.PrimaryKeyRelatedField(many=True, queryset=Portico.objects.none())

    class Meta:
        model = TramoPeaje
        fields = ["id", "zona_a", "zona_b", "porticos"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if "version" in self.context:
            zonas = Zona.objects.filter(version=self.version)
            self._relacion("zona_a", zonas)
            self._relacion("zona_b", zonas)
            self._relacion("porticos", Portico.objects.filter(version=self.version))

    def validate(self, datos):
        a = datos.get("zona_a", getattr(self.instance, "zona_a", None))
        b = datos.get("zona_b", getattr(self.instance, "zona_b", None))
        if not datos.get("porticos", True):
            raise serializers.ValidationError({"porticos": ["Elige al menos un pórtico."]})
        otros = TramoPeaje.objects.filter(version=self.version, zona_a__in=[a, b], zona_b__in=[a, b])
        if self.instance is not None:
            otros = otros.exclude(pk=self.instance.pk)
        if otros.exists():
            raise serializers.ValidationError({"zona_b": ["Ya hay un tramo entre esas zonas."]})
        return datos


class FranjaPeajeSerializer(_DeLaVersion):
    class Meta:
        model = FranjaPeaje
        fields = ["id", "dias", "desde", "hasta", "tipo"]

    def validate_dias(self, dias):
        if not dias or len(set(dias)) != len(dias) or any(d > 6 for d in dias):
            raise serializers.ValidationError("Elige días distintos, de 0 (lunes) a 6 (domingo).")
        return sorted(dias)

    def validate(self, datos):
        desde = datos.get("desde", getattr(self.instance, "desde", None))
        hasta = datos.get("hasta", getattr(self.instance, "hasta", None))
        if desde and hasta and desde >= hasta:
            raise serializers.ValidationError({"hasta": ["La franja termina antes de empezar."]})
        return datos


class PoliticaPeajesSerializer(_ConCondiciones):
    class Meta:
        model = PoliticaPeajes
        fields = [
            "modo",
            "monto_fijo",
            "condiciones",
            "paga",
            "reembolso",
            "tope_sin_aprobacion",
            "requiere_comprobante",
        ]

    def validate(self, datos):
        modo = datos.get("modo", getattr(self.instance, "modo", None))
        if (
            modo == ModoPeajes.FIJO
            and datos.get("monto_fijo", getattr(self.instance, "monto_fijo", None)) is None
        ):
            raise serializers.ValidationError({"monto_fijo": ["Indica el monto por viaje."]})
        self._revisar(
            "condiciones",
            datos.get("condiciones", getattr(self.instance, "condiciones", [])),
            errores_condiciones,
        )
        return datos


class PoliticaCobroSerializer(_DeLaVersion):
    motivos_ajuste = serializers.ListField(
        child=serializers.CharField(max_length=60), allow_empty=True, max_length=20, required=False
    )

    class Meta:
        model = PoliticaCobro
        fields = [
            "fuente_km",
            "ajuste_conductor",
            "tope_ajuste",
            "redondeo",
            "despachador_puede_publicar",
            "motivos_ajuste",
            "espera_aprobacion_min",
            "mostrar_precio_pasajero",
        ]

    def validate_motivos_ajuste(self, motivos):
        limpios = [" ".join(m.split()) for m in motivos]
        if len({m.lower() for m in limpios}) != len(limpios):
            raise serializers.ValidationError("Hay motivos repetidos.")
        return limpios


class CambiosTipoVersionSerializer(serializers.Serializer):
    agregados = serializers.IntegerField()
    quitados = serializers.IntegerField()
    cambiados = serializers.IntegerField()


class VersionSerializer(serializers.ModelSerializer):
    cambios = serializers.DictField(
        child=CambiosTipoVersionSerializer(),
        read_only=True,
        required=False,
        help_text="Contra la versión anterior",
    )
    publicada_por = serializers.CharField(source="publicada_por.nombre", default=None, read_only=True)
    creada_por = serializers.CharField(source="creada_por.nombre", default=None, read_only=True)

    class Meta:
        model = VersionTarifa
        fields = [
            "id",
            "numero",
            "estado",
            "vigente_desde",
            "usar_precios_fijos",
            "nota",
            "creada_por",
            "creada_en",
            "publicada_por",
            "publicada_en",
            "cambios",
        ]
        read_only_fields = fields


class ResumenVersionSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    numero = serializers.IntegerField()
    vigente_desde = serializers.DateTimeField(allow_null=True)


class ResumenBorradorSerializer(ResumenVersionSerializer):
    cambios = serializers.IntegerField(help_text="Ediciones desde que se creó el borrador")
    usar_precios_fijos = serializers.BooleanField()


class ResumenTarifasSerializer(serializers.Serializer):
    vigente = ResumenVersionSerializer(allow_null=True)
    programada = ResumenVersionSerializer(allow_null=True)
    borrador = ResumenBorradorSerializer(allow_null=True)
    puede_publicar = serializers.BooleanField()


class BorradorEditarSerializer(serializers.Serializer):
    usar_precios_fijos = serializers.BooleanField(required=False)
    nota = serializers.CharField(max_length=200, allow_blank=True, required=False)


class FeriadoSerializer(serializers.ModelSerializer):
    class Meta:
        model = FeriadoEmpresa
        fields = ["id", "fecha", "nombre"]

    def validate_fecha(self, fecha):
        otros = FeriadoEmpresa.objects.filter(empresa_id=self.context["empresa_id"], fecha=fecha)
        if self.instance is not None:
            otros = otros.exclude(pk=self.instance.pk)
        if otros.exists():
            raise serializers.ValidationError("Ya hay un feriado en esa fecha.")
        return fecha


class ImportarExcelSerializer(serializers.Serializer):
    archivo = serializers.FileField(help_text="Planilla .xlsx con la primera fila de encabezados.")
    confirmar = serializers.BooleanField(
        default=False, help_text="false: solo valida y muestra el informe. true: guarda si no hay errores."
    )


class FilaExcelSerializer(serializers.Serializer):
    fila = serializers.IntegerField()
    datos = serializers.DictField(child=serializers.CharField(allow_blank=True))
    errores = serializers.ListField(child=serializers.CharField())


class InformeExcelSerializer(serializers.Serializer):
    filas = FilaExcelSerializer(many=True)
    validas = serializers.IntegerField()
    con_errores = serializers.IntegerField()
    guardadas = serializers.IntegerField()
