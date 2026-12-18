"""Settings de pytest (se fijan con `--ds` en pyproject.toml, por encima de cualquier variable de entorno).

Las tareas corren en el mismo proceso, y el broker en memoria impide llegar al worker de desarrollo: sus IDs
son de la base de pruebas, y allá correrían contra la base de desarrollo. Se fija aquí porque Celery lee esta
configuración de settings: cambiarla después, desde un conftest, no perdura.
"""

from .settings import *  # noqa: F403

CELERY_TASK_ALWAYS_EAGER = True
CELERY_BROKER_URL = "memory://"
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
CORREO_ARCHIVO_LOCAL = ""
CORREO_ATAJO_LOCAL = ""

# Origen del panel en las pruebas (el mismo ORIGEN_PANEL de conftest.py). Las rutas WebSocket lo leen al
# importarse (apps/flota/routing.py), antes de que un fixture pueda cambiarlo: no puede depender del .env.
PANEL_ORIGENES = ["http://localhost:5173"]

# DC-105: la base de pruebas parte sin comunas. Los fixtures crean comunas sintéticas con códigos reales
# (13101, 13123…) que chocarían con el catálogo; la prueba de la migración lo activa a propósito.
CARGAR_COMUNAS_AL_MIGRAR = False
