"""Backend de correo para desarrollo: imprime en consola y opcionalmente guarda una copia en archivo local.

Se activa solo cuando `DEBUG=True`, `CORREO_PROVEEDOR != "ses"` y `CORREO_ARCHIVO_LOCAL` está definido.
Multiplataforma: expande `~` con `Path.expanduser()` y no depende de módulos de settings externos.
"""

import logging
import threading
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.mail.backends.console import EmailBackend as ConsoleEmailBackend

from apps.cuentas.correo_marca import _ENLACE

logger = logging.getLogger(__name__)

_ZONA_SANTIAGO = ZoneInfo("America/Santiago")
_SEPARADOR = "=" * 72
_MAX_CORREOS = 20
_LOCK_ESCRITURA = threading.Lock()


def _extraer_enlaces(texto: str) -> list[str]:
    return list(dict.fromkeys(_ENLACE.findall(texto)))


def _formatear_correo(mensaje, enlaces: list[str]) -> str:
    ahora = datetime.now(_ZONA_SANTIAGO).strftime("%Y-%m-%d %H:%M:%S (%Z)")
    lista_para = getattr(mensaje, "to", None) or []
    destinatarios = ", ".join(str(dest) for dest in lista_para) or "(Sin destinatario)"
    asunto = str(getattr(mensaje, "subject", None) or "").strip() or "(Sin asunto)"
    cuerpo = str(getattr(mensaje, "body", None) or "").rstrip() or "(Sin contenido)"
    links_txt = "\n".join(enlaces) if enlaces else "(Sin enlaces)"
    return (
        f"Fecha/hora : {ahora}\n"
        f"Para       : {destinatarios}\n"
        f"Asunto     : {asunto}\n\n"
        f"LINKS DIRECTOS:\n"
        f"{links_txt}\n\n"
        f"{cuerpo}"
    )


def _registrar_en_archivo(archivo: Path, bloque: str) -> None:
    with _LOCK_ESCRITURA:
        archivo.parent.mkdir(parents=True, exist_ok=True)
        anteriores: list[str] = []
        if archivo.exists():
            contenido_previo = archivo.read_text(encoding="utf-8").replace("\r\n", "\n")
            anteriores = [
                parte.strip() for parte in contenido_previo.split(f"\n{_SEPARADOR}\n") if parte.strip()
            ]
        bloques = [bloque, *anteriores][:_MAX_CORREOS]
        contenido_nuevo = f"\n\n{_SEPARADOR}\n\n".join(bloques) + "\n"
        archivo.write_text(contenido_nuevo, encoding="utf-8")


def _actualizar_atajo(atajo: Path, enlace: str) -> None:
    with _LOCK_ESCRITURA:
        atajo.parent.mkdir(parents=True, exist_ok=True)
        atajo.write_text(f"[InternetShortcut]\nURL={enlace}\n", encoding="utf-8")


class BackendConsolaYArchivo(ConsoleEmailBackend):
    """Imprime el correo en consola y guarda los últimos 20 correos en `CORREO_ARCHIVO_LOCAL`."""

    def send_messages(self, email_messages):
        if not email_messages:
            return super().send_messages(email_messages)
        mensajes = list(email_messages)
        enviados = super().send_messages(mensajes)
        if not enviados:
            return enviados

        ruta_archivo = (getattr(settings, "CORREO_ARCHIVO_LOCAL", "") or "").strip()
        if not ruta_archivo:
            return enviados

        archivo = Path(ruta_archivo).expanduser()
        ruta_atajo = (getattr(settings, "CORREO_ATAJO_LOCAL", "") or "").strip()
        atajo = Path(ruta_atajo).expanduser() if ruta_atajo else None

        for mensaje in mensajes[:enviados]:
            cuerpo = str(getattr(mensaje, "body", None) or "")
            enlaces = _extraer_enlaces(cuerpo)
            bloque = _formatear_correo(mensaje, enlaces)
            try:
                _registrar_en_archivo(archivo, bloque)
            except Exception:
                logger.warning(
                    "No se pudo guardar el correo local en %s.",
                    archivo,
                    exc_info=True,
                )
            if atajo is not None and enlaces:
                try:
                    _actualizar_atajo(atajo, enlaces[0])
                except Exception:
                    logger.warning(
                        "No se pudo actualizar el atajo de correo local en %s.",
                        atajo,
                        exc_info=True,
                    )
        return enviados
