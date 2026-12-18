"""Pruebas unitarias de `BackendConsolaYArchivo` y su activación en `config.settings`."""

import importlib
import io
import logging
from pathlib import Path

from django.core.mail import EmailMessage

from apps.integraciones.correo_archivo import _SEPARADOR, BackendConsolaYArchivo
from config import settings as settings_modulo
from config import settings_pruebas


def _enviar(asunto: str, cuerpo: str, destino: str = "pasajero@ejemplo.cl") -> tuple[int, str]:
    stream = io.StringIO()
    backend = BackendConsolaYArchivo(stream=stream)
    mensaje = EmailMessage(asunto, cuerpo, "no-responder@flotaagil.example", [destino])
    enviados = backend.send_messages([mensaje])
    return enviados, stream.getvalue()


def test_correo_con_enlace_guarda_arriba_y_actualiza_atajo(settings, tmp_path):
    archivo = tmp_path / "correos-flotaagil.txt"
    atajo = tmp_path / "abrir-ultimo-link.url"
    settings.CORREO_ARCHIVO_LOCAL = str(archivo)
    settings.CORREO_ATAJO_LOCAL = str(atajo)

    enviados1, consola1 = _enviar(
        "Primer correo",
        "Abre https://ejemplo.cl/primero para continuar.",
    )
    enviados2, consola2 = _enviar(
        "Confirma tu reserva N.º 42",
        "Hola Ana:\n\nConfirma en http://localhost:5173/solicitar/demo/confirmar/abc123.\n"
        "O revisa https://ejemplo.cl/ayuda.",
    )

    assert (enviados1, enviados2) == (1, 1)
    assert "Primer correo" in consola1
    assert "http://localhost:5173/solicitar/demo/confirmar/abc123" in consola2

    contenido = archivo.read_text(encoding="utf-8")
    bloques = [b.strip() for b in contenido.split(f"\n{_SEPARADOR}\n") if b.strip()]
    assert len(bloques) == 2
    assert "Asunto     : Confirma tu reserva N.º 42" in bloques[0]
    assert "Para       : pasajero@ejemplo.cl" in bloques[0]
    assert (
        "LINKS DIRECTOS:\nhttp://localhost:5173/solicitar/demo/confirmar/abc123\nhttps://ejemplo.cl/ayuda"
    ) in bloques[0]
    assert "Asunto     : Primer correo" in bloques[1]

    assert atajo.read_text(encoding="utf-8") == (
        "[InternetShortcut]\nURL=http://localhost:5173/solicitar/demo/confirmar/abc123\n"
    )


def test_correo_informativo_sin_enlace_conserva_atajo_anterior(settings, tmp_path):
    archivo = tmp_path / "correos-flotaagil.txt"
    atajo = tmp_path / "abrir-ultimo-link.url"
    settings.CORREO_ARCHIVO_LOCAL = str(archivo)
    settings.CORREO_ATAJO_LOCAL = str(atajo)

    _enviar(
        "Confirma tu reserva N.º 10",
        "Confirma aquí: http://localhost:5173/solicitar/demo/confirmar/tok10",
    )
    _enviar(
        "Tu conductor para la reserva N.º 10",
        "Hola Ana:\n\nTu conductor es Luis Pérez, en Toyota Corolla, patente ABCD12.",
    )

    bloques = [b.strip() for b in archivo.read_text(encoding="utf-8").split(f"\n{_SEPARADOR}\n") if b.strip()]
    assert len(bloques) == 2
    assert "Asunto     : Tu conductor para la reserva N.º 10" in bloques[0]
    assert "LINKS DIRECTOS:\n(Sin enlaces)" in bloques[0]
    assert "Toyota Corolla, patente ABCD12." in bloques[0]

    assert atajo.read_text(encoding="utf-8") == (
        "[InternetShortcut]\nURL=http://localhost:5173/solicitar/demo/confirmar/tok10\n"
    )


def test_mantiene_limite_de_20_correos_con_el_mas_reciente_primero(settings, tmp_path):
    archivo = tmp_path / "correos-flotaagil.txt"
    settings.CORREO_ARCHIVO_LOCAL = str(archivo)
    settings.CORREO_ATAJO_LOCAL = ""

    for numero in range(1, 26):
        _enviar(f"Aviso #{numero}", f"Contenido del aviso {numero}.")

    bloques = [b.strip() for b in archivo.read_text(encoding="utf-8").split(f"\n{_SEPARADOR}\n") if b.strip()]
    assert len(bloques) == 20
    assert "Asunto     : Aviso #25" in bloques[0]
    assert "Asunto     : Aviso #6" in bloques[-1]
    texto_completo = archivo.read_text(encoding="utf-8")
    assert "Aviso #5" not in texto_completo
    assert "Aviso #1\n" not in texto_completo


def test_error_al_escribir_en_disco_registra_warning_sin_fallar(settings, tmp_path, monkeypatch, caplog):
    archivo = tmp_path / "correos-flotaagil.txt"
    settings.CORREO_ARCHIVO_LOCAL = str(archivo)
    settings.CORREO_ATAJO_LOCAL = ""

    def fallar_escritura(*args, **kwargs):
        raise PermissionError("disco de solo lectura")

    monkeypatch.setattr(Path, "write_text", fallar_escritura)

    with caplog.at_level(logging.WARNING, logger="apps.integraciones.correo_archivo"):
        enviados, consola = _enviar("Aviso de prueba", "Texto de prueba.")

    assert enviados == 1
    assert "Aviso de prueba" in consola
    assert any("No se pudo guardar el correo local" in r.message for r in caplog.records)


def test_activacion_en_settings_respeta_debug_y_proveedor(monkeypatch, tmp_path):
    ruta_tmp = str(tmp_path / "correos.txt")

    try:
        # Activo solo con DEBUG=true, CORREO_PROVEEDOR!=ses y CORREO_ARCHIVO_LOCAL no vacío.
        monkeypatch.setenv("DJANGO_DEBUG", "true")
        monkeypatch.setenv("CORREO_PROVEEDOR", "consola")
        monkeypatch.setenv("CORREO_ARCHIVO_LOCAL", ruta_tmp)
        recargado = importlib.reload(settings_modulo)
        assert recargado.EMAIL_BACKEND == "apps.integraciones.correo_archivo.BackendConsolaYArchivo"

        # Con DEBUG=false no se activa.
        monkeypatch.setenv("DJANGO_DEBUG", "false")
        recargado = importlib.reload(settings_modulo)
        assert recargado.EMAIL_BACKEND == "django.core.mail.backends.console.EmailBackend"

        # Con CORREO_PROVEEDOR=ses no se activa.
        monkeypatch.setenv("DJANGO_DEBUG", "true")
        monkeypatch.setenv("CORREO_PROVEEDOR", "ses")
        monkeypatch.setenv("SES_SMTP_USUARIO", "AKIAEJEMPLO")
        monkeypatch.setenv("SES_SMTP_CLAVE", "clave-de-ejemplo")
        recargado = importlib.reload(settings_modulo)
        assert recargado.EMAIL_BACKEND == "django.core.mail.backends.smtp.EmailBackend"
    finally:
        monkeypatch.undo()
        importlib.reload(settings_modulo)


def test_settings_pruebas_usa_locmem_sin_archivo():
    assert settings_pruebas.EMAIL_BACKEND == "django.core.mail.backends.locmem.EmailBackend"
    assert settings_pruebas.CORREO_ARCHIVO_LOCAL == ""
    assert settings_pruebas.CORREO_ATAJO_LOCAL == ""
