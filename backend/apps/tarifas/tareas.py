"""CC-28 (HU-82): tareas de Celery de las tarifas."""

from celery import shared_task

from . import publicacion


@shared_task
def activar_programadas() -> int:
    """Celery Beat, cada minuto: activa las versiones programadas cuya hora llegó."""
    return publicacion.activar_programadas()
