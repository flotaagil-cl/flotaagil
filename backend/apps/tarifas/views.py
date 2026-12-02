"""CC-28 (HU-81): API de tarifas (`/api/tarifas/`).

Acceso: el administrador, y el despachador con el módulo Tarifas (`con_modulo`); otra empresa no existe (404).
Las lecturas muestran el borrador si existe y, si no, la vigente (`?version=vigente` fuerza la vigente).
Toda escritura ocurre sobre el borrador, que la primera edición crea copiando la vigente, y queda en AUDITORIA
con la versión como `entidad_id`.
"""

import json

from django.db import transaction
from django.db.models import Max, ProtectedError
from django.http import HttpResponse
from drf_spectacular.utils import (
    OpenApiParameter,
    OpenApiResponse,
    OpenApiTypes,
    extend_schema,
    extend_schema_view,
)
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import SAFE_METHODS
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.auditoria.models import Entidad
from apps.auditoria.servicios import registrar
from apps.comun.permisos import con_modulo
from apps.cuentas.models import Modulo, Rol

from . import excel, versiones
from .models import (
    Comuna,
    EstadoVersion,
    FeriadoEmpresa,
    FranjaPeaje,
    PoliticaCobro,
    PoliticaPeajes,
    Portico,
    PrecioFijo,
    Recargo,
    Regla,
    TramoPeaje,
    VersionTarifa,
    Zona,
)
from .serializers import (
    BorradorEditarSerializer,
    ComunaSerializer,
    FeriadoSerializer,
    FranjaPeajeSerializer,
    ImportarExcelSerializer,
    InformeExcelSerializer,
    PoliticaCobroSerializer,
    PoliticaPeajesSerializer,
    PorticoSerializer,
    PrecioFijoSerializer,
    RecargoSerializer,
    ReglaSerializer,
    ReordenarSerializer,
    ResumenTarifasSerializer,
    TramoPeajeSerializer,
    VersionSerializer,
    ZonaSerializer,
)

CON_TARIFAS = [con_modulo(Modulo.TARIFAS)]
ETIQUETA = ["tarifas"]
VERSION = OpenApiParameter(
    "version",
    str,
    enum=["vigente"],
    required=False,
    description="vigente: lee la versión vigente aunque haya borrador",
)


def _version_de_lectura(request) -> VersionTarifa | None:
    if request.query_params.get("version") == "vigente":
        return versiones.vigente(request.user.empresa_id)
    return versiones.para_leer(request.user.empresa_id)


def puede_publicar(usuario) -> bool:
    """El administrador, siempre; el despachador con el módulo, si la tarifa vigente lo permite."""
    if usuario.rol == Rol.ADMINISTRADOR:
        return True
    actual = versiones.vigente(usuario.empresa_id)
    politica = PoliticaCobro.objects.filter(version=actual).first() if actual else None
    return bool(usuario.tiene_modulo(Modulo.TARIFAS) and politica and politica.despachador_puede_publicar)


def _resumen(version: VersionTarifa | None, **extra) -> dict | None:
    if version is None:
        return None
    return {"id": version.pk, "numero": version.numero, "vigente_desde": version.vigente_desde, **extra}


def resumen(usuario) -> dict:
    empresa_id = usuario.empresa_id
    borrador = versiones.borrador(empresa_id)
    programada = VersionTarifa.objects.filter(empresa_id=empresa_id, estado=EstadoVersion.PROGRAMADA).first()
    return {
        "vigente": _resumen(versiones.vigente(empresa_id)),
        "programada": _resumen(programada),
        "borrador": _resumen(
            borrador, cambios=versiones.cambios(borrador), usar_precios_fijos=borrador.usar_precios_fijos
        )
        if borrador
        else None,
        "puede_publicar": puede_publicar(usuario),
    }


@extend_schema(tags=ETIQUETA)
class ResumenView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(summary="Versión vigente, programada y borrador", responses=ResumenTarifasSerializer)
    def get(self, request):
        return Response(resumen(request.user))


@extend_schema(tags=ETIQUETA)
class BorradorView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Crear el borrador (copia la vigente) o devolver el existente",
        request=None,
        responses=ResumenTarifasSerializer,
    )
    def post(self, request):
        versiones.obtener_borrador(request.user)
        return Response(resumen(request.user))

    @extend_schema(
        summary="Editar datos del borrador (auditado)",
        request=BorradorEditarSerializer,
        responses=ResumenTarifasSerializer,
    )
    def patch(self, request):
        entrada = BorradorEditarSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        borrador = versiones.obtener_borrador(request.user)
        previos = {campo: getattr(borrador, campo) for campo in entrada.validated_data}
        for campo, valor in entrada.validated_data.items():
            setattr(borrador, campo, valor)
        borrador.save(update_fields=list(entrada.validated_data) or None)
        versiones.auditar(request.user, borrador, "EDITAR_BORRADOR", previos)
        return Response(resumen(request.user))

    @extend_schema(summary="Descartar el borrador (auditado)", request=None, responses={204: None})
    def delete(self, request):
        if not versiones.descartar_borrador(request.user):
            raise NotFound("No hay un borrador.")
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema(tags=ETIQUETA)
class VersionesView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(summary="Historial de versiones", responses=VersionSerializer(many=True))
    def get(self, request):
        from .validacion import diferencias

        lista = list(
            VersionTarifa.objects.filter(empresa_id=request.user.empresa_id).select_related(
                "creada_por", "publicada_por"
            )
        )
        # Ordenadas de la más nueva a la más antigua: cada una contra la que le sigue.
        for version, anterior in zip(lista, [*lista[1:], None], strict=True):
            version.cambios = diferencias(anterior, version)
        return Response(VersionSerializer(lista, many=True).data)


@extend_schema(tags=ETIQUETA)
class ComunasView(APIView):
    permission_classes = CON_TARIFAS

    @extend_schema(
        summary="Catálogo de comunas",
        parameters=[OpenApiParameter("q", str, required=False, description="Parte del nombre")],
        responses=ComunaSerializer(many=True),
    )
    def get(self, request):
        comunas = list(Comuna.objects.all())
        if texto := excel.normalizar(request.query_params.get("q", "")):
            comunas = [c for c in comunas if texto in excel.normalizar(c.nombre)]
        return Response(ComunaSerializer(comunas, many=True).data)


class GeocercaOpcionSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    nombre = serializers.CharField()


@extend_schema(tags=ETIQUETA)
class GeocercasView(APIView):
    """HU-84: las geocercas de la empresa, para crear zonas de área (no se dibujan zonas nuevas, DC-99)."""

    permission_classes = CON_TARIFAS

    @extend_schema(summary="Geocercas de la empresa", responses=GeocercaOpcionSerializer(many=True))
    def get(self, request):
        from apps.aeropuerto.models import Geocerca

        geocercas = Geocerca.objects.filter(empresa_id=request.user.empresa_id).order_by("nombre")
        return Response([{"id": g.pk, "nombre": g.nombre} for g in geocercas])


class _Contenido(viewsets.ModelViewSet):
    """Contenido de la tarifa. Las escrituras van al borrador; `entidad` nombra las acciones de auditoría."""

    permission_classes = CON_TARIFAS
    pagination_class = None
    modelo = None
    entidad = ""
    relacionados: tuple = ()

    def _version(self) -> VersionTarifa | None:
        if not hasattr(self, "_version_cache"):
            if self.request.method in SAFE_METHODS:
                self._version_cache = _version_de_lectura(self.request)
            elif self.action == "create" or self.action in getattr(self, "acciones_que_crean", ()):
                self._version_cache = versiones.obtener_borrador(self.request.user)
            else:
                self._version_cache = versiones.borrador(self.request.user.empresa_id)
        return self._version_cache

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return self.modelo.objects.none()
        version = self._version()
        if version is None:
            return self.modelo.objects.none()
        consulta = self.modelo.objects.filter(version=version)
        return consulta.prefetch_related(*self.relacionados) if self.relacionados else consulta

    def get_serializer_context(self):
        contexto = super().get_serializer_context()
        if getattr(self, "swagger_fake_view", False):
            return contexto
        version = self._version()
        if version is not None:
            contexto["version"] = version
        return contexto

    def _auditar(self, accion: str, datos: dict) -> None:
        versiones.auditar(self.request.user, self._version(), f"{accion}_{self.entidad}", datos)

    def perform_create(self, serializer):
        objeto = serializer.save(version=self._version())
        self._auditar("CREAR", {"id": objeto.pk})

    def perform_update(self, serializer):
        antes = self.get_serializer(serializer.instance).data
        objeto = serializer.save()
        self._auditar("EDITAR", {"id": objeto.pk, "antes": dict(antes)})

    def perform_destroy(self, instancia):
        antes = self.get_serializer(instancia).data
        pk = instancia.pk
        try:
            with transaction.atomic():
                instancia.delete()
        except ProtectedError as error:
            raise serializers.ValidationError(
                {"detail": "Está en uso en la tarifa; quítalo de ahí primero."}
            ) from error
        self._auditar("BORRAR", {"id": pk, "antes": dict(antes)})


def _importar(vista, request, funcion, columnas):
    entrada = ImportarExcelSerializer(data=request.data)
    entrada.is_valid(raise_exception=True)
    filas = excel.leer(entrada.validated_data["archivo"], columnas)
    confirmar = entrada.validated_data["confirmar"]
    version = vista._version()
    informe = funcion(version, filas, confirmar=confirmar)
    if confirmar and informe["con_errores"]:
        return Response(informe, status=status.HTTP_400_BAD_REQUEST)
    if confirmar:
        vista._auditar("IMPORTAR", {"filas": informe["guardadas"]})
    return Response(informe)


def _descarga(contenido: bytes, nombre: str) -> HttpResponse:
    respuesta = HttpResponse(contenido, content_type=excel.TIPO_XLSX)
    respuesta["Content-Disposition"] = f'attachment; filename="{nombre}"'
    return respuesta


IMPORTAR = {
    "summary": "Importar desde Excel (todo o nada; auditado)",
    "request": {"multipart/form-data": ImportarExcelSerializer},
    "responses": {200: InformeExcelSerializer, 400: InformeExcelSerializer},
}
EXPORTAR = {"summary": "Exportar a Excel", "responses": {(200, excel.TIPO_XLSX): OpenApiTypes.BINARY}}
LISTA = extend_schema(parameters=[VERSION])


class FormaZonaSerializer(serializers.Serializer):
    geometria = serializers.JSONField(
        allow_null=True, help_text="GeoJSON (WGS 84), simplificado; null sin forma"
    )


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class ZonaViewSet(_Contenido):
    modelo, entidad, serializer_class, relacionados = Zona, "ZONA", ZonaSerializer, ("comunas",)

    @extend_schema(
        summary="Forma de la zona para el mapa pequeño de su tarjeta", responses=FormaZonaSerializer
    )
    @action(detail=True, methods=["get"])
    def forma(self, request, pk=None):
        """Pulido de Tarifas: el área dibujada o la unión de sus comunas, simplificada (~100 m)."""
        zona = self.get_object()
        if zona.tipo == "AREA":
            figura = zona.geocerca.poligono if zona.geocerca else None
        else:
            figuras = [c.geometria for c in zona.comunas.all() if c.geometria is not None]
            figura = figuras[0] if figuras else None
            for otra in figuras[1:]:
                figura = figura.union(otra)
        if figura is None:
            return Response({"geometria": None})
        figura = figura.simplify(0.001, preserve_topology=True)
        return Response({"geometria": json.loads(figura.geojson)})


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class RecargoViewSet(_Contenido):
    modelo, entidad, serializer_class = Recargo, "RECARGO", RecargoSerializer


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class PrecioFijoViewSet(_Contenido):
    modelo, entidad, serializer_class = PrecioFijo, "PRECIO", PrecioFijoSerializer
    relacionados = ("recargos",)
    acciones_que_crean = ("importar",)

    def get_queryset(self):
        return (
            super()
            .get_queryset()
            .select_related("origen_comuna", "origen_zona", "destino_comuna", "destino_zona")
        )

    @extend_schema(**IMPORTAR)
    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def importar(self, request):
        return _importar(self, request, excel.importar_precios, excel.COLUMNAS_PRECIOS)

    @extend_schema(parameters=[VERSION], **EXPORTAR)
    @action(detail=False, methods=["get"])
    def exportar(self, request):
        version = self._version()
        if version is None:
            raise NotFound("Aún no hay una tarifa.")
        return _descarga(excel.exportar_precios(version), f"precios-fijos-v{version.numero}.xlsx")


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class PorticoViewSet(_Contenido):
    modelo, entidad, serializer_class = Portico, "PORTICO", PorticoSerializer
    acciones_que_crean = ("importar",)

    @extend_schema(**IMPORTAR)
    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def importar(self, request):
        return _importar(self, request, excel.importar_porticos, excel.COLUMNAS_PORTICOS)

    @extend_schema(parameters=[VERSION], **EXPORTAR)
    @action(detail=False, methods=["get"])
    def exportar(self, request):
        version = self._version()
        if version is None:
            raise NotFound("Aún no hay una tarifa.")
        return _descarga(excel.exportar_porticos(version), f"porticos-v{version.numero}.xlsx")


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class TramoPeajeViewSet(_Contenido):
    modelo, entidad, serializer_class, relacionados = TramoPeaje, "TRAMO", TramoPeajeSerializer, ("porticos",)


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class FranjaPeajeViewSet(_Contenido):
    modelo, entidad, serializer_class = FranjaPeaje, "FRANJA", FranjaPeajeSerializer


@extend_schema(tags=ETIQUETA)
@extend_schema_view(list=LISTA)
class ReglaViewSet(_Contenido):
    """La regla general no se borra ni se mueve: va siempre al final."""

    modelo, entidad, serializer_class, relacionados = Regla, "REGLA", ReglaSerializer, ("recargos",)
    acciones_que_crean = ("reordenar",)

    def perform_create(self, serializer):
        version = self._version()
        ultimo = Regla.objects.filter(version=version, es_general=False).aggregate(n=Max("orden"))["n"]
        objeto = serializer.save(version=version, orden=(ultimo or 0) + 1)
        self._auditar("CREAR", {"id": objeto.pk})

    def perform_destroy(self, instancia):
        if instancia.es_general:
            raise serializers.ValidationError({"detail": "La regla general no se puede borrar."})
        super().perform_destroy(instancia)

    @extend_schema(
        summary="Reordenar las reglas (auditado)",
        request=ReordenarSerializer,
        responses={200: ReglaSerializer(many=True)},
    )
    @action(detail=False, methods=["post"])
    def reordenar(self, request):
        entrada = ReordenarSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        version = self._version()
        reglas = Regla.objects.filter(version=version, es_general=False)
        actuales = list(reglas.values_list("pk", flat=True))
        ids = entrada.validated_data["ids"]
        if sorted(ids) != sorted(actuales):
            raise serializers.ValidationError(
                {"ids": ["Indica todas las reglas (sin la general), cada una una vez."]}
            )
        with transaction.atomic():
            for orden, pk in enumerate(ids, start=1):
                Regla.objects.filter(pk=pk).update(orden=orden)
        self._auditar("REORDENAR", {"antes": actuales})
        return Response(self.get_serializer(self.get_queryset(), many=True).data)


class _Politica(APIView):
    """Una por versión: se lee de la versión que corresponda y se edita en el borrador."""

    permission_classes = CON_TARIFAS
    modelo = None
    serializer_class = None
    entidad = ""

    def _de(self, version):
        objeto = self.modelo.objects.filter(version=version).first() if version else None
        if objeto is None:
            raise NotFound("Aún no hay una tarifa.")
        return objeto

    def get(self, request):
        return Response(self.serializer_class(self._de(_version_de_lectura(request))).data)

    def _guardar(self, request, parcial: bool):
        borrador = versiones.obtener_borrador(request.user)
        objeto = self._de(borrador)
        entrada = self.serializer_class(
            objeto, data=request.data, partial=parcial, context={"version": borrador}
        )
        entrada.is_valid(raise_exception=True)
        nuevo = entrada.validated_data.get(
            "despachador_puede_publicar", getattr(objeto, "despachador_puede_publicar", None)
        )
        if request.user.rol != Rol.ADMINISTRADOR and nuevo != getattr(
            objeto, "despachador_puede_publicar", None
        ):
            raise PermissionDenied("Solo el administrador decide si los despachadores pueden publicar.")
        antes = dict(self.serializer_class(objeto).data)
        entrada.save()
        versiones.auditar(request.user, borrador, f"EDITAR_{self.entidad}", {"antes": antes})
        return Response(entrada.data)

    def put(self, request):
        return self._guardar(request, parcial=False)

    def patch(self, request):
        return self._guardar(request, parcial=True)


def _documentar_politica(clase, serializador, nombre):
    return extend_schema_view(
        get=extend_schema(tags=ETIQUETA, summary=f"{nombre}", parameters=[VERSION], responses=serializador),
        put=extend_schema(
            tags=ETIQUETA,
            summary=f"{nombre}: editar en el borrador (auditado)",
            request=serializador,
            responses=serializador,
        ),
        patch=extend_schema(
            tags=ETIQUETA,
            summary=f"{nombre}: editar en el borrador (auditado)",
            request=serializador,
            responses=serializador,
        ),
    )(clase)


class PoliticaPeajesView(_Politica):
    modelo, serializer_class, entidad = PoliticaPeajes, PoliticaPeajesSerializer, "PEAJES"


class PoliticaCobroView(_Politica):
    modelo, serializer_class, entidad = PoliticaCobro, PoliticaCobroSerializer, "COBRO"


PoliticaPeajesView = _documentar_politica(PoliticaPeajesView, PoliticaPeajesSerializer, "Política de peajes")
PoliticaCobroView = _documentar_politica(
    PoliticaCobroView, PoliticaCobroSerializer, "Política de cobro del conductor"
)


@extend_schema(tags=ETIQUETA)
class FeriadoViewSet(
    mixins.ListModelMixin, mixins.CreateModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet
):
    """DC-92: feriados propios de la empresa (los nacionales, de la librería `holidays`). No se versionan."""

    permission_classes = CON_TARIFAS
    serializer_class = FeriadoSerializer
    pagination_class = None

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return FeriadoEmpresa.objects.none()
        return FeriadoEmpresa.objects.filter(empresa_id=self.request.user.empresa_id)

    def get_serializer_context(self):
        return {
            **super().get_serializer_context(),
            "empresa_id": getattr(self.request.user, "empresa_id", None),
        }

    def _auditar(self, accion: str, datos: dict) -> None:
        registrar(
            usuario=self.request.user,
            entidad=Entidad.EMPRESA,
            entidad_id=self.request.user.empresa_id,
            accion=accion,
            datos_previos=datos,
        )

    def perform_create(self, serializer):
        feriado = serializer.save(empresa_id=self.request.user.empresa_id)
        self._auditar("CREAR_FERIADO", {"id": feriado.pk})

    @extend_schema(responses={204: OpenApiResponse(description="Borrado")})
    def destroy(self, request, *args, **kwargs):
        return super().destroy(request, *args, **kwargs)

    def perform_destroy(self, instancia):
        self._auditar(
            "BORRAR_FERIADO",
            {"id": instancia.pk, "fecha": instancia.fecha.isoformat(), "nombre": instancia.nombre},
        )
        instancia.delete()
