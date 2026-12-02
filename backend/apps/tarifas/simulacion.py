"""CC-28 (HU-82): simulador y API de revisión y publicación (`/api/tarifas/validar|simular|publicar/`)."""

from django.contrib.gis.geos import Point
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.comun.permisos import con_modulo
from apps.cuentas.models import Modulo
from apps.reservas.models import Canal

from . import calculo, publicacion, servicios, validacion, versiones
from .models import Comuna, FuenteKm, PoliticaCobro, Regla, Zona
from .serializers import ResumenTarifasSerializer
from .views import CON_TARIFAS, ETIQUETA, puede_publicar, resumen


class LugarSimuladoSerializer(serializers.Serializer):
    """Un punto (lat y lon), una comuna (código CUT) o una zona de la tarifa (nombre)."""

    lat = serializers.FloatField(required=False, min_value=-90, max_value=90)
    lon = serializers.FloatField(required=False, min_value=-180, max_value=180)
    comuna = serializers.CharField(required=False)
    zona = serializers.CharField(required=False)

    def validate(self, datos):
        punto = "lat" in datos and "lon" in datos
        if sum((punto, "comuna" in datos, "zona" in datos)) != 1:
            raise serializers.ValidationError("Indica un punto (lat y lon), una comuna o una zona.")
        if "comuna" in datos and not Comuna.objects.filter(codigo=datos["comuna"]).exists():
            raise serializers.ValidationError({"comuna": ["Comuna desconocida."]})
        return datos


class RecargoManualSerializer(serializers.Serializer):
    recargo = serializers.IntegerField()
    cantidad = serializers.IntegerField(required=False, min_value=0)
    monto = serializers.IntegerField(required=False, min_value=0)


class SimularSerializer(serializers.Serializer):
    version = serializers.ChoiceField(choices=["borrador", "vigente"], required=False)
    origen = LugarSimuladoSerializer()
    destino = LugarSimuladoSerializer()
    fecha_hora = serializers.DateTimeField()
    km = serializers.DecimalField(
        max_digits=6, decimal_places=1, min_value=0, required=False, allow_null=True
    )
    minutos = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    categoria = serializers.IntegerField(required=False, allow_null=True)
    pasajeros = serializers.IntegerField(min_value=1, max_value=7, default=1)
    maletas = serializers.IntegerField(min_value=0, max_value=20, default=0)
    convenio = serializers.IntegerField(required=False, allow_null=True)
    canal = serializers.ChoiceField(choices=Canal.choices, required=False, allow_null=True)
    tipo_reserva = serializers.ChoiceField(choices=["NORMAL", "POR_HORA"], default="NORMAL")
    horas = serializers.DecimalField(
        max_digits=4, decimal_places=1, min_value=0, required=False, allow_null=True
    )
    espera_min = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    peajes_reales = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    recargos = RecargoManualSerializer(many=True, required=False)


class LineaSerializer(serializers.Serializer):
    tipo = serializers.CharField()
    concepto = serializers.CharField()
    cantidad = serializers.IntegerField()
    monto = serializers.IntegerField()
    aplicado_por = serializers.CharField()
    visible_pasajero = serializers.BooleanField()


class CotizacionSerializer(serializers.Serializer):
    version = serializers.IntegerField(help_text="Número de la versión usada")
    origen_precio = serializers.CharField(allow_null=True, help_text="PRECIO_FIJO | REGLA | GENERAL")
    nombre = serializers.CharField()
    nombre_publico = serializers.CharField()
    lineas = LineaSerializer(many=True)
    base = serializers.IntegerField()
    recargos = serializers.IntegerField()
    descuento = serializers.IntegerField()
    redondeo = serializers.IntegerField()
    subtotal = serializers.IntegerField()
    peajes = serializers.IntegerField()
    total = serializers.IntegerField(help_text="Lo que cobra el conductor")
    por_calcular = serializers.CharField(allow_null=True)
    origen_comuna = serializers.CharField(allow_null=True)
    destino_comuna = serializers.CharField(allow_null=True)
    origen_zonas = serializers.ListField(child=serializers.CharField())
    destino_zonas = serializers.ListField(child=serializers.CharField())
    feriado = serializers.BooleanField()


def _ubicar(lugar: dict, version) -> tuple[str | None, frozenset]:
    if "zona" in lugar:
        if not Zona.objects.filter(version=version, nombre=lugar["zona"]).exists():
            raise serializers.ValidationError({"zona": [f"La zona «{lugar['zona']}» no está en la tarifa."]})
        return None, frozenset({lugar["zona"]})
    punto = Point(lugar["lon"], lugar["lat"], srid=4326) if "lat" in lugar else None
    comuna = lugar.get("comuna") or (servicios.comuna_de(punto) if punto else None)
    return comuna, servicios.zonas_de(version, comuna, punto)


def cotizacion_a_dict(cotizacion: calculo.Cotizacion, version, extra: dict) -> dict:
    return {
        "version": version.numero,
        "origen_precio": cotizacion.origen,
        "nombre": cotizacion.nombre,
        "nombre_publico": cotizacion.nombre_publico,
        "lineas": [linea.__dict__ for linea in cotizacion.lineas],
        "base": cotizacion.base,
        "recargos": cotizacion.recargos,
        "descuento": cotizacion.descuento,
        "redondeo": cotizacion.redondeo,
        "subtotal": cotizacion.subtotal,
        "peajes": cotizacion.peajes,
        "total": cotizacion.total,
        "por_calcular": cotizacion.por_calcular,
        **extra,
    }


@extend_schema(tags=ETIQUETA)
class SimularView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Probar un viaje contra el borrador o la vigente",
        request=SimularSerializer,
        responses=CotizacionSerializer,
    )
    def post(self, request):
        entrada = SimularSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        d = entrada.validated_data
        empresa_id = request.user.empresa_id
        version = (
            versiones.vigente(empresa_id)
            if d.get("version") == "vigente"
            else versiones.para_leer(empresa_id)
        )
        if version is None:
            raise NotFound("Aún no hay una tarifa.")
        cotizacion, extra = simular(empresa_id, d, version)
        return Response(cotizacion_a_dict(cotizacion, version, extra))


def simular(empresa_id: int, d: dict, version) -> tuple[calculo.Cotizacion, dict]:
    """Cotiza un viaje de prueba con el motor (no guarda nada). Lo usan el simulador y el precio estimado."""
    origen_comuna, origen_zonas = _ubicar(d["origen"], version)
    destino_comuna, destino_zonas = _ubicar(d["destino"], version)
    momento = d["fecha_hora"]
    feriado = servicios.es_feriado(empresa_id, timezone.localtime(momento).date())
    datos = calculo.DatosViaje(
        momento=momento,
        origen_comuna=origen_comuna,
        destino_comuna=destino_comuna,
        origen_zonas=origen_zonas,
        destino_zonas=destino_zonas,
        metros=None if d.get("km") is None else int(d["km"] * 1000),
        minutos=d.get("minutos"),
        convenio_id=d.get("convenio"),
        canal=d.get("canal"),
        categoria_id=d.get("categoria"),
        pasajeros=d["pasajeros"],
        maletas=d["maletas"],
        tipo_reserva=d["tipo_reserva"],
        minutos_contratados=None if d.get("horas") is None else int(d["horas"] * 60),
        espera_min=d.get("espera_min"),
        feriado=feriado,
        manuales=tuple(
            calculo.RecargoManual(r["recargo"], r.get("cantidad"), r.get("monto"))
            for r in d.get("recargos", [])
        ),
        peajes_reales=d.get("peajes_reales"),
    )
    cotizacion = calculo.cotizar(datos, servicios.cargar(version))
    extra = {
        "origen_comuna": origen_comuna,
        "destino_comuna": destino_comuna,
        "origen_zonas": sorted(origen_zonas),
        "destino_zonas": sorted(destino_zonas),
        "feriado": feriado,
    }
    return cotizacion, extra


class ItemRevisionSerializer(serializers.Serializer):
    donde = serializers.CharField()
    mensaje = serializers.CharField()
    clave = serializers.CharField(help_text="Huella del aviso: cambia si cambia lo que lo produce (DC-106)")
    aceptado = serializers.BooleanField(
        default=False, help_text="Aviso marcado «Es intencional» en el borrador (los errores, nunca)"
    )
    comunas = serializers.ListField(
        child=serializers.CharField(),
        required=False,
        help_text="Códigos CUT, en el aviso de comunas sin precio",
    )


class CambiosTipoSerializer(serializers.Serializer):
    agregados = serializers.IntegerField()
    quitados = serializers.IntegerField()
    cambiados = serializers.IntegerField()


class CambiosSerializer(serializers.Serializer):
    precios_fijos = CambiosTipoSerializer()
    reglas = CambiosTipoSerializer()
    recargos = CambiosTipoSerializer()
    zonas = CambiosTipoSerializer()
    porticos = CambiosTipoSerializer()


class RevisionSerializer(serializers.Serializer):
    errores = ItemRevisionSerializer(many=True)
    avisos = ItemRevisionSerializer(many=True)
    cambios = CambiosSerializer(help_text="Contra la versión vigente")
    puede_publicar = serializers.BooleanField()


@extend_schema(tags=ETIQUETA)
class ValidarView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Errores, avisos y cambios del borrador antes de publicar", responses=RevisionSerializer
    )
    def get(self, request):
        borrador = versiones.borrador(request.user.empresa_id)
        if borrador is None:
            raise NotFound("No hay un borrador.")
        return Response(_revision(request.user, borrador))


def _revision(usuario, borrador) -> dict:
    revision = validacion.revisar(borrador)
    aceptados = set(borrador.avisos_aceptados)
    for aviso in revision["avisos"]:
        aviso["aceptado"] = aviso["clave"] in aceptados
    cambios = validacion.diferencias(versiones.vigente(usuario.empresa_id), borrador)
    return {**revision, "cambios": cambios, "puede_publicar": puede_publicar(usuario)}


class AceptarAvisoSerializer(serializers.Serializer):
    clave = serializers.CharField(max_length=32)


@extend_schema(tags=ETIQUETA)
class AceptarAvisoView(APIView):
    """DC-106: «Es intencional». Se guarda en el borrador (por versión) y queda en la auditoría."""

    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Marcar un aviso del borrador como intencional (auditado)",
        request=AceptarAvisoSerializer,
        responses=RevisionSerializer,
    )
    def post(self, request):
        entrada = AceptarAvisoSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        borrador = versiones.borrador(request.user.empresa_id)
        if borrador is None:
            raise NotFound("No hay un borrador.")
        clave = entrada.validated_data["clave"]
        aviso = next((a for a in validacion.revisar(borrador)["avisos"] if a["clave"] == clave), None)
        if aviso is None:
            raise serializers.ValidationError({"clave": ["Ese aviso ya no está en el borrador."]})
        if clave not in borrador.avisos_aceptados:
            borrador.avisos_aceptados = [*borrador.avisos_aceptados, clave]
            borrador.save(update_fields=["avisos_aceptados"])
            versiones.auditar(
                request.user,
                borrador,
                "ACEPTAR_AVISO",
                {"donde": aviso["donde"], "mensaje": aviso["mensaje"]},
            )
        return Response(_revision(request.user, borrador))


class PublicarSerializer(serializers.Serializer):
    vigente_desde = serializers.DateTimeField(
        required=False, allow_null=True, help_text="Vacío: de inmediato"
    )
    nota = serializers.CharField(max_length=200, required=False, allow_blank=True)


@extend_schema(tags=ETIQUETA)
class PublicarView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Publicar el borrador de inmediato o programado (auditado)",
        description="Responde 400 con `errores` y `avisos` si la tarifa tiene errores. Los viajes con precio "
        "fijado no cambian.",
        request=PublicarSerializer,
        responses={200: ResumenTarifasSerializer},
    )
    def post(self, request):
        if not puede_publicar(request.user):
            raise PermissionDenied("No tienes permiso para publicar la tarifa.")
        entrada = PublicarSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        publicacion.publicar(
            request.user,
            vigente_desde=entrada.validated_data.get("vigente_desde"),
            nota=entrada.validated_data.get("nota"),
        )
        return Response(resumen(request.user))


@extend_schema(tags=ETIQUETA)
class CancelarProgramadaView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Cancelar la versión programada (auditado)", request=None, responses=ResumenTarifasSerializer
    )
    def post(self, request):
        if not puede_publicar(request.user):
            raise PermissionDenied("No tienes permiso para publicar la tarifa.")
        publicacion.cancelar_programada(request.user)
        return Response(resumen(request.user), status=status.HTTP_200_OK)


# --- Pulido de Tarifas: «Así queda» con un ejemplo en pesos ------------------------------------------------


class EjemploReglaSerializer(serializers.Serializer):
    formula = serializers.ChoiceField(choices=["FIJO", "KM", "TIEMPO", "KM_TIEMPO", "TRAMOS", "POR_HORA"])
    parametros = serializers.DictField()
    minimo = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    maximo = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    redondeo = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    descuento_tipo = serializers.ChoiceField(choices=["PORCENTAJE", "MONTO"], required=False, allow_null=True)
    descuento_valor = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    km = serializers.DecimalField(max_digits=6, decimal_places=1, min_value=0, default=15)
    minutos = serializers.IntegerField(min_value=0, default=25)
    horas = serializers.DecimalField(max_digits=4, decimal_places=1, min_value=0, default=2)


class RespuestaEjemploSerializer(serializers.Serializer):
    total = serializers.IntegerField(allow_null=True, help_text="Null si los parámetros están incompletos")
    km = serializers.DecimalField(max_digits=6, decimal_places=1)
    minutos = serializers.IntegerField()
    horas = serializers.DecimalField(max_digits=4, decimal_places=1)


@extend_schema(tags=ETIQUETA)
class EjemploReglaView(APIView):
    """Lo que cobra una regla (aún sin guardar) en un viaje de ejemplo, con el motor: base, mínimo, máximo,
    descuento y redondeo. Sin recargos ni peajes. «La que corresponda» y «Tabla» dependen de otras reglas o
    rutas: no tienen un ejemplo aislado."""

    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Ejemplo en pesos de una regla",
        request=EjemploReglaSerializer,
        responses=RespuestaEjemploSerializer,
    )
    def post(self, request):
        entrada = EjemploReglaSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        d = entrada.validated_data
        regla = calculo.Regla(
            id=0,
            nombre="Ejemplo",
            formula=d["formula"],
            parametros=d["parametros"],
            minimo=d.get("minimo"),
            maximo=d.get("maximo"),
            redondeo=d.get("redondeo"),
            descuento_tipo=d.get("descuento_tipo"),
            descuento_valor=d.get("descuento_valor") or 0,
        )
        datos = calculo.DatosViaje(
            momento=timezone.now(),
            metros=int(d["km"] * 1000),
            minutos=d["minutos"],
            tipo_reserva="POR_HORA" if d["formula"] == "POR_HORA" else "NORMAL",
            minutos_contratados=int(d["horas"] * 60),
        )
        try:
            base, _ = calculo._base_ajustada(regla, None, datos)
            total = calculo.redondear(base, d.get("redondeo") or 0)
        except (KeyError, TypeError, ValueError, calculo.SinDatos):
            total = None
        return Response({"total": total, "km": d["km"], "minutos": d["minutos"], "horas": d["horas"]})


# --- Pulido de Tarifas: el precio en vivo del formulario de reservas -------------------------------------

FORMULAS_CON_KM = {"KM", "TIEMPO", "KM_TIEMPO", "TRAMOS"}


class PuntoSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)


class PrecioEstimadoSerializer(serializers.Serializer):
    origen = PuntoSerializer()
    destino = PuntoSerializer()
    fecha_hora = serializers.DateTimeField()
    km = serializers.DecimalField(
        max_digits=6, decimal_places=1, min_value=0, required=False, allow_null=True
    )
    minutos = serializers.IntegerField(min_value=0, required=False, allow_null=True)
    categoria = serializers.IntegerField(required=False, allow_null=True)
    pasajeros = serializers.IntegerField(min_value=1, max_value=7, default=1)
    maletas = serializers.IntegerField(min_value=0, max_value=20, default=0)
    convenio = serializers.IntegerField(required=False, allow_null=True)
    canal = serializers.ChoiceField(choices=Canal.choices, required=False, allow_null=True)


class RespuestaPrecioEstimadoSerializer(serializers.Serializer):
    sin_tarifa = serializers.BooleanField(help_text="La empresa aún no publica una tarifa")
    cotizacion = CotizacionSerializer(allow_null=True)
    queda = serializers.ChoiceField(
        choices=["CONFIRMADO", "AL_TERMINAR", "POR_CALCULAR"],
        allow_null=True,
        help_text="CONFIRMADO al confirmar la reserva; AL_TERMINAR con los km reales; POR_CALCULAR sin km",
    )
    pide_km = serializers.BooleanField(help_text="La regla cobra por km o minuto con los km del despacho")


@extend_schema(tags=["reservas"])
class PrecioEstimadoView(APIView):
    """Lo que costaría la reserva que se está escribiendo, con la tarifa vigente. No guarda nada."""

    permission_classes = [con_modulo(Modulo.RESERVAS)]

    @extend_schema(
        summary="Precio en vivo del formulario de reserva (sin guardar)",
        request=PrecioEstimadoSerializer,
        responses=RespuestaPrecioEstimadoSerializer,
    )
    def post(self, request):
        entrada = PrecioEstimadoSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        d = entrada.validated_data
        empresa_id = request.user.empresa_id
        version = versiones.vigente(empresa_id)
        if version is None:
            return Response({"sin_tarifa": True, "cotizacion": None, "queda": None, "pide_km": False})
        cotizacion, extra = simular(empresa_id, {**d, "tipo_reserva": "NORMAL"}, version)
        politica = PoliticaCobro.objects.filter(version=version).first()
        gps = politica is not None and politica.fuente_km == FuenteKm.GPS
        regla = (
            Regla.objects.filter(version=version, pk=cotizacion.referencia_id).first()
            if cotizacion.origen in ("REGLA", "GENERAL")
            else None
        )
        con_km = regla is not None and regla.formula in FORMULAS_CON_KM
        faltan_km = bool(cotizacion.por_calcular) and "km" in cotizacion.por_calcular.lower()
        if cotizacion.por_calcular:
            queda = "POR_CALCULAR"
        elif con_km and gps:
            queda = "AL_TERMINAR"
        else:
            queda = "CONFIRMADO"
        return Response(
            {
                "sin_tarifa": False,
                "cotizacion": cotizacion_a_dict(cotizacion, version, extra),
                "queda": queda,
                "pide_km": not gps and (con_km or faltan_km),
            }
        )
