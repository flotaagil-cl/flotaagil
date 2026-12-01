"""CC-28 (HU-82, DC-97): publicar el borrador, de inmediato o programado.

Publicar bloquea la fila de la empresa: así no se cruzan dos publicaciones ni una publicación con la
creación de un borrador. De inmediato, la vigente pasa a ARCHIVADA y el borrador a VIGENTE. Programado, el
borrador pasa a PROGRAMADA y la tarea `activar_programadas` (Celery Beat, cada minuto) la activa a su hora.
Con errores no se publica. Los viajes con precio fijado no cambian (RN-22): guardan la versión con que se
cotizaron.
"""

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.auditoria.models import Entidad
from apps.auditoria.servicios import registrar
from apps.cuentas.models import Empresa

from . import validacion, versiones
from .models import EstadoVersion, VersionTarifa

MINUTOS_MINIMOS_PROGRAMAR = 5


class ErroresDeTarifa(ValidationError):
    def __init__(self, revision: dict):
        super().__init__(
            {"errores": revision["errores"], "avisos": revision["avisos"]}, code="tarifa_con_errores"
        )


def _activar(version: VersionTarifa, momento, usuario=None) -> None:
    VersionTarifa.objects.filter(empresa_id=version.empresa_id, estado=EstadoVersion.VIGENTE).update(
        estado=EstadoVersion.ARCHIVADA
    )
    version.estado = EstadoVersion.VIGENTE
    version.vigente_desde = momento
    version.save(update_fields=["estado", "vigente_desde"])
    registrar(
        usuario=usuario,
        empresa_id=version.empresa_id,
        entidad=Entidad.TARIFA,
        entidad_id=version.pk,
        accion="ACTIVAR",
        datos_previos={"numero": version.numero},
    )


def publicar(usuario, *, vigente_desde=None, nota: str | None = None) -> VersionTarifa:
    with transaction.atomic():
        Empresa.objects.select_for_update().get(pk=usuario.empresa_id)
        borrador = versiones.borrador(usuario.empresa_id)
        if borrador is None:
            raise ValidationError({"detail": "No hay un borrador que publicar."}, code="sin_borrador")
        revision = validacion.revisar(borrador)
        if revision["errores"]:
            raise ErroresDeTarifa(revision)
        ahora = timezone.now()
        programada = VersionTarifa.objects.filter(
            empresa_id=usuario.empresa_id, estado=EstadoVersion.PROGRAMADA
        )
        if vigente_desde is not None:
            if vigente_desde < ahora + timezone.timedelta(minutes=MINUTOS_MINIMOS_PROGRAMAR):
                raise ValidationError(
                    {
                        "vigente_desde": [
                            f"Programa al menos {MINUTOS_MINIMOS_PROGRAMAR} minutos hacia adelante."
                        ]
                    }
                )
            if programada.exists():
                raise ValidationError(
                    {"vigente_desde": ["Ya hay una versión programada: cancélala antes de programar otra."]},
                    code="ya_programada",
                )
        anterior = versiones.vigente(usuario.empresa_id)
        cambios = validacion.diferencias(anterior, borrador)
        if nota is not None:
            borrador.nota = nota
        borrador.publicada_por = usuario
        borrador.publicada_en = ahora
        borrador.save(update_fields=["nota", "publicada_por", "publicada_en"])
        datos = {"numero": borrador.numero, "cambios": cambios, "avisos": len(revision["avisos"])}
        if vigente_desde is None:
            # Publicar de inmediato reemplaza también a una versión programada pendiente.
            programada.update(estado=EstadoVersion.ARCHIVADA)
            _activar(borrador, ahora, usuario)
            versiones.auditar(usuario, borrador, "PUBLICAR", datos)
        else:
            borrador.estado = EstadoVersion.PROGRAMADA
            borrador.vigente_desde = vigente_desde
            borrador.save(update_fields=["estado", "vigente_desde"])
            versiones.auditar(
                usuario, borrador, "PROGRAMAR", {**datos, "vigente_desde": vigente_desde.isoformat()}
            )
    return borrador


def cancelar_programada(usuario) -> VersionTarifa:
    """La programada vuelve a ser el borrador si no hay otro; si lo hay, queda archivada."""
    with transaction.atomic():
        Empresa.objects.select_for_update().get(pk=usuario.empresa_id)
        programada = VersionTarifa.objects.filter(
            empresa_id=usuario.empresa_id, estado=EstadoVersion.PROGRAMADA
        ).first()
        if programada is None:
            raise ValidationError({"detail": "No hay una versión programada."}, code="sin_programada")
        hay_borrador = versiones.borrador(usuario.empresa_id) is not None
        programada.estado = EstadoVersion.ARCHIVADA if hay_borrador else EstadoVersion.BORRADOR
        programada.vigente_desde = None
        programada.publicada_por = None
        programada.publicada_en = None
        programada.save(update_fields=["estado", "vigente_desde", "publicada_por", "publicada_en"])
        versiones.auditar(usuario, programada, "CANCELAR_PROGRAMADA", {"numero": programada.numero})
    return programada


def activar_programadas(ahora=None) -> int:
    """Activa las versiones programadas cuya hora llegó. Devuelve cuántas activó."""
    ahora = ahora or timezone.now()
    activadas = 0
    pendientes = VersionTarifa.objects.filter(estado=EstadoVersion.PROGRAMADA, vigente_desde__lte=ahora)
    for empresa_id in pendientes.values_list("empresa_id", flat=True).distinct():
        with transaction.atomic():
            Empresa.objects.select_for_update().get(pk=empresa_id)
            version = pendientes.filter(empresa_id=empresa_id).first()
            if version is not None:
                _activar(version, version.vigente_desde)
                activadas += 1
    return activadas
