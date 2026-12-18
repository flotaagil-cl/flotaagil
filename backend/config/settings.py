"""Configuración de FlotaÁgil. Los valores sensibles o propios del entorno se leen de variables de entorno."""

from datetime import timedelta
from pathlib import Path

import environ
from celery.schedules import crontab

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env()
if (BASE_DIR / ".env").exists():
    environ.Env.read_env(BASE_DIR / ".env", overwrite=False)

SECRET_KEY = env("DJANGO_SECRET_KEY")
DEBUG = env.bool("DJANGO_DEBUG", default=False)
ALLOWED_HOSTS = env.list("DJANGO_ALLOWED_HOSTS", default=["localhost", "127.0.0.1"])
ADMIN_URL = env("DJANGO_ADMIN_URL", default="admin/")

INSTALLED_APPS = [
    # Daphne primero: `runserver` sirve HTTP y WebSocket (ASGI) en desarrollo.
    "daphne",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.gis",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "drf_spectacular",
    "channels",
    "django_filters",
    "apps.cuentas",
    "apps.flota",
    "apps.convenios",
    "apps.reservas",
    "apps.aeropuerto",
    "apps.auditoria",
    "apps.chat",
    "apps.tarifas",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# Capa de canales (HU-02): grupos por empresa para el mapa en tiempo real.
CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {"hosts": [env("REDIS_URL", default="redis://localhost:6379/0")]},
    }
}
# HU-02: una posición más antigua que esto se marca como no confiable en el mapa.
POSICION_CONFIABLE_SEGUNDOS = env.int("POSICION_CONFIABLE_SEGUNDOS", default=60)

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# PostgreSQL 16 + PostGIS: DATABASE_URL con esquema postgis://
DATABASES = {"default": env.db("DATABASE_URL")}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Si GDAL/GEOS no están en la ruta estándar del sistema (no aplica en la imagen Docker).
GDAL_LIBRARY_PATH = env("GDAL_LIBRARY_PATH", default=None)
GEOS_LIBRARY_PATH = env("GEOS_LIBRARY_PATH", default=None)

AUTH_USER_MODEL = "cuentas.Usuario"
# RNF: contraseñas con PBKDF2-SHA256.
PASSWORD_HASHERS = ["django.contrib.auth.hashers.PBKDF2PasswordHasher"]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "es-cl"
TIME_ZONE = "America/Santiago"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"

# CC-27 (DC-83): logos de las empresas. En desarrollo, disco local; en el despliegue (#75) S3 solo con
# variables de entorno: ARCHIVOS_BACKEND=storages.backends.s3.S3Storage, ARCHIVOS_S3_BUCKET y
# ARCHIVOS_S3_REGION (las credenciales llegan por el rol de la instancia). Se sirven por la API, así que el
# bucket puede ser privado.
MEDIA_ROOT = env("MEDIA_ROOT", default=str(BASE_DIR / "media"))
_ARCHIVOS_BACKEND = env("ARCHIVOS_BACKEND", default="django.core.files.storage.FileSystemStorage")
STORAGES = {
    "default": {
        "BACKEND": _ARCHIVOS_BACKEND,
        "OPTIONS": {
            "bucket_name": env("ARCHIVOS_S3_BUCKET", default=""),
            "region_name": env("ARCHIVOS_S3_REGION", default="us-east-1"),
        }
        if _ARCHIVOS_BACKEND.endswith("S3Storage")
        else {},
    },
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
STATIC_ROOT = BASE_DIR / "staticfiles"

REST_FRAMEWORK = {
    # JWT de simplejwt más el bloqueo de cambio de contraseña pendiente (DC-14).
    "DEFAULT_AUTHENTICATION_CLASSES": ["apps.cuentas.jwt.AutenticacionJWT"],
    # Todo error con solo `detail` lleva además `code` (p. ej. cambio_password_requerido, flota_en_uso).
    "EXCEPTION_HANDLER": "apps.comun.excepciones.error_con_codigo",
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_THROTTLE_RATES": {
        "login": env("THROTTLE_LOGIN", default="10/min"),
        # Portal público (HU-19), por IP: ráfaga y sostenido. Holgados porque en el aeropuerto muchos
        # pasajeros comparten IP (wifi, NAT); el control principal es el límite por teléfono.
        "portal_minuto": env("THROTTLE_PORTAL_MINUTO", default="20/min"),
        "portal_hora": env("THROTTLE_PORTAL_HORA", default="200/hour"),
        # DC-59 (HU-60): solicitud pública de convenio, por IP (la reserva usa los parámetros de la empresa).
        "reserva_publica": env("THROTTLE_RESERVA_PUBLICA", default="20/hour"),
        # CC-19: antispam moderado del chat, por usuario.
        "chat": env("THROTTLE_CHAT", default="20/min"),
        # HU-71: sugerencias de direcciones, por usuario con sesión o por IP.
        "sugerencias": env("THROTTLE_SUGERENCIAS", default="30/min"),
    },
    # Proxies delante de Django (Nginx en producción = 1) para obtener la IP real del cliente.
    "NUM_PROXIES": int(env("DJANGO_NUM_PROXIES", default=""))
    if env("DJANGO_NUM_PROXIES", default="")
    else None,
    "DEFAULT_FILTER_BACKENDS": ["django_filters.rest_framework.DjangoFilterBackend"],
}

# Consultas de monitoreo por minuto: el nivel Personal de AeroAPI permite 10 conjuntos de resultados.
VUELOS_CONSULTAS_POR_MINUTO = env.int("VUELOS_CONSULTAS_POR_MINUTO", default=8)

# Celery: worker y beat. El broker usa otra base de Redis que la caché y los canales.
CELERY_BROKER_URL = env(
    "CELERY_BROKER_URL",
    default=env("REDIS_URL", default="redis://localhost:6379/0").rsplit("/", 1)[0] + "/1",
)
CELERY_TIMEZONE = TIME_ZONE
CELERY_TASK_IGNORE_RESULT = True
CELERY_TASK_ACKS_LATE = True  # si el worker muere a medias, la tarea se entrega de nuevo
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
# Síncrono, sin worker: solo para medir o depurar. Devuelve el envío a la petición.
CELERY_TASK_ALWAYS_EAGER = env.bool("CELERY_TASK_ALWAYS_EAGER", default=False)
# `expires` evita que se acumulen si el worker estuvo detenido: cada pasada revisa todo lo vencido.
CELERY_BEAT_SCHEDULE = {
    "expirar-solicitudes-rn06": {
        "task": "apps.reservas.tareas.expirar_solicitudes",
        "schedule": timedelta(seconds=60),
        "options": {"expires": 60},
    },
    "monitorear-vuelos-hu27": {
        "task": "apps.aeropuerto.tareas.monitorear_vuelos",
        "schedule": timedelta(seconds=60),
        "options": {"expires": 60},
    },
    "revisar-fila-hu29": {
        "task": "apps.aeropuerto.tareas.revisar_fila",
        "schedule": timedelta(seconds=60),
        "options": {"expires": 60},
    },
    # RN-15 (DC-48): una vez al día, de madrugada (hora de Chile), se borran las posiciones de más de 30 días.
    "purgar-posiciones-rn15": {
        "task": "apps.flota.tareas.purgar_posiciones_gps",
        "schedule": crontab(hour=3, minute=17),
        "options": {"expires": 3600},
    },
    # RN-15 (HU-68): mensajes del chat y del historial de WhatsApp de más de 12 meses.
    "purgar-mensajes-rn15": {
        "task": "apps.reservas.tareas.purgar_mensajes",
        "schedule": crontab(hour=3, minute=37),
        "options": {"expires": 3600},
    },
    # CC-28 (HU-82): activa las tarifas programadas cuando llega su hora.
    "activar-tarifas-cc28": {
        "task": "apps.tarifas.tareas.activar_programadas",
        "schedule": timedelta(seconds=60),
        "options": {"expires": 60},
    },
    "expirar-asignaciones-rn04": {
        "task": "apps.reservas.tareas.expirar_asignaciones",
        "schedule": timedelta(seconds=5),
        "options": {"expires": 5},
    },
}

# Caché compartida en Redis: contadores de throttling coherentes entre procesos (Gunicorn, workers).
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": env("REDIS_URL", default="redis://localhost:6379/0"),
        "KEY_PREFIX": "flotaagil",
    }
}

# Portal (HU-19): máximo de solicitudes por teléfono y empresa en la ventana (alineado con RN-06).
PORTAL_MAX_SOLICITUDES_POR_TELEFONO = env.int("PORTAL_MAX_SOLICITUDES_POR_TELEFONO", default=3)
PORTAL_VENTANA_TELEFONO = timedelta(minutes=env.int("PORTAL_VENTANA_TELEFONO_MIN", default=15))

# Geocodificador (DC-05): sin clave se usa el de desarrollo (determinístico, sin servicios externos).
GOOGLE_GEOCODING_API_KEY = env("GOOGLE_GEOCODING_API_KEY", default="")
# HU-70 (DC-71): google | nominatim | desarrollo. Vacío: Google con clave; sin clave, Nominatim con DEBUG.
GEOCODIFICADOR = env("GEOCODIFICADOR", default="")
# HU-71 (DC-72): photon | ninguno. Vacío: photon con DEBUG y ninguno en producción.
SUGERIDOR_DIRECCIONES = env("SUGERIDOR_DIRECCIONES", default="")
# Vuelos (HU-26): FlightAware AeroAPI si hay clave; si no, el consultor de desarrollo.
# Se validan las llegadas a AEROPUERTO_IATA.
FLIGHTAWARE_API_KEY = env("FLIGHTAWARE_API_KEY", default="")
AEROPUERTO_IATA = env("AEROPUERTO_IATA", default="SCL")

# RN-15 (HU-68, CC-19): retención de los mensajes del chat y del historial de WhatsApp (12 meses).
RETENCION_MENSAJES_DIAS = env.int("RETENCION_MENSAJES_DIAS", default=365)

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=env.int("JWT_ACCESS_MIN", default=15)),
    "REFRESH_TOKEN_LIFETIME": timedelta(hours=env.int("JWT_REFRESH_HORAS", default=12)),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": False,
    "SIGNING_KEY": SECRET_KEY,
}

# RN-15: las posiciones GPS se conservan 30 días; la app no puede enviar posiciones más antiguas.
RETENCION_POSICIONES_DIAS = 30

# Contraseña temporal que genera el administrador (HU-10): vence si no se cambia en este plazo.
PASSWORD_TEMPORAL_HORAS = env.int("PASSWORD_TEMPORAL_HORAS", default=72)

# Panel web: el refresh viaja en una cookie httpOnly; el access se guarda solo en memoria.
JWT_COOKIE = {
    "nombre": "refresh_panel",
    "ruta": "/api/auth/",
    "samesite": "Lax",
    "secure": env.bool("JWT_COOKIE_SECURE", default=not DEBUG),
}

# Duración máxima de una sesión del panel desde el login, aunque se renueve.
# La app del conductor no la tiene.
JWT_SESION_MAX = timedelta(hours=env.int("JWT_SESION_MAX_HORAS", default=12))

# Orígenes desde los que el navegador puede llamar a login, refresh y logout del panel: comparación exacta
# con el encabezado Origin o, si falta, con el origen del Referer. Vacío = nadie entra al panel.
PANEL_ORIGENES = env.list("PANEL_ORIGENES", default=[])

# Bloqueo temporal al llegar a 5 intentos fallidos (USUARIO.intentos_fallidos).
LOGIN_MAX_INTENTOS = 5
LOGIN_BLOQUEO = timedelta(minutes=env.int("LOGIN_BLOQUEO_MIN", default=15))

# HU-25 (DC-27): link del convenio. Bloqueo por convenio y sesión que vence por inactividad.
CONVENIO_MAX_INTENTOS = env.int("CONVENIO_MAX_INTENTOS", default=5)
CONVENIO_BLOQUEO = timedelta(minutes=env.int("CONVENIO_BLOQUEO_MIN", default=15))
CONVENIO_SESION = timedelta(minutes=env.int("CONVENIO_SESION_MIN", default=120))

SPECTACULAR_SETTINGS = {
    "TITLE": "FlotaÁgil API",
    "DESCRIPTION": "API de FlotaÁgil: panel web, portal del pasajero y app del conductor.",
    "VERSION": "0.1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "COMPONENT_SPLIT_REQUEST": True,
    # Nombres estables de los enums en el contrato (y en los tipos TypeScript generados).
    "ENUM_NAME_OVERRIDES": {
        "EstadoViajeEnum": "apps.reservas.models.EstadoViaje",
        "CanalEnum": "apps.reservas.models.Canal",
        "CanalPanelEnum": ["TELEFONO", "WHATSAPP", "CONVENIO"],
        "EstadoConductorEnum": "apps.flota.models.EstadoConductor",
        "TipoAlertaVueloEnum": "apps.aeropuerto.models.TipoAlertaVuelo",
        "DireccionMensajeEnum": "apps.reservas.models.DireccionMensaje",
        "EstadoConvenioEnum": "apps.convenios.models.EstadoConvenio",
        "RolEnum": "apps.cuentas.models.Rol",
        "RolPanelEnum": ["ADMINISTRADOR", "DESPACHADOR"],
        "TipoVueloEnum": "apps.reservas.models.TipoVuelo",
        # CC-28 (HU-83): el precio del viaje.
        "TipoLineaEnum": "apps.reservas.models.TipoLinea",
        "EstadoLineaEnum": "apps.reservas.models.EstadoLinea",
        "EstadoCotizacionEnum": "apps.reservas.models.EstadoCotizacion",
        "FormulaEnum": "apps.tarifas.models.Formula",
        # Pulido de Tarifas (DC-106): las fórmulas con un ejemplo aislado en pesos.
        "FormulaEjemploEnum": ["FIJO", "KM", "TIEMPO", "KM_TIEMPO", "TRAMOS", "POR_HORA"],
    },
}

# Producción (TLS 1.2+ con HSTS en Nginx); se activan por entorno.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = env.bool("DJANGO_SECURE_SSL_REDIRECT", default=False)
SECURE_HSTS_SECONDS = env.int("DJANGO_SECURE_HSTS_SECONDS", default=0)
SECURE_HSTS_INCLUDE_SUBDOMAINS = SECURE_HSTS_SECONDS > 0
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"consola": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["consola"], "level": env("DJANGO_LOG_LEVEL", default="INFO")},
}


# HU-33 (DC-34): correo. `consola` en desarrollo; `ses` usa la interfaz SMTP de Amazon SES (sin dependencias).
CORREO_PROVEEDOR = env("CORREO_PROVEEDOR", default="consola")
DEFAULT_FROM_EMAIL = env("CORREO_REMITENTE", default="FlotaÁgil <no-responder@flotaagil.example>")
CORREO_ARCHIVO_LOCAL = env("CORREO_ARCHIVO_LOCAL", default="").strip()
CORREO_ATAJO_LOCAL = env("CORREO_ATAJO_LOCAL", default="").strip()
if CORREO_PROVEEDOR == "ses":
    EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    EMAIL_HOST = env("SES_SMTP_HOST", default="email-smtp.us-east-1.amazonaws.com")
    EMAIL_PORT = env.int("SES_SMTP_PUERTO", default=587)
    EMAIL_USE_TLS = True
    EMAIL_HOST_USER = env("SES_SMTP_USUARIO")
    EMAIL_HOST_PASSWORD = env("SES_SMTP_CLAVE")
    EMAIL_TIMEOUT = 10
elif DEBUG and CORREO_ARCHIVO_LOCAL:
    EMAIL_BACKEND = "apps.integraciones.correo_archivo.BackendConsolaYArchivo"
else:
    EMAIL_BACKEND = "django.core.mail.backends.console.EmailBackend"

# HU-35: dirección pública de la web, para los enlaces de los correos (recuperar la contraseña).
WEB_URL_BASE = env("WEB_URL_BASE", default="http://localhost:5173").rstrip("/")
# HU-41 (DC-45): el enlace para recuperar vence a los 30 min; hasta 3 envíos por correo cada 15 min.
PASSWORD_RESET_TIMEOUT = env.int("RECUPERAR_PASSWORD_MINUTOS", default=30) * 60
RECUPERAR_MAX_ENVIOS = env.int("RECUPERAR_MAX_ENVIOS", default=3)
RECUPERAR_VENTANA_MIN = env.int("RECUPERAR_VENTANA_MIN", default=15)
# HU-41 (DC-45): reenvíos del WhatsApp de activación por cuenta en la misma ventana.
ACTIVACION_MAX_REENVIOS = env.int("ACTIVACION_MAX_REENVIOS", default=3)
# DC-61 (CC-19): vigencia del enlace de activación de la cuenta del pasajero, desde su envío.
ACTIVACION_CUENTA_HORAS = env.int("ACTIVACION_CUENTA_HORAS", default=24)
# DC-62 (CC-19, HU-65): Web Push con VAPID. Sin claves, los avisos del viaje van por correo (con la casilla).
WEBPUSH_VAPID_PUBLICA = env("WEBPUSH_VAPID_PUBLICA", default="")
WEBPUSH_VAPID_PRIVADA = env("WEBPUSH_VAPID_PRIVADA", default="")
WEBPUSH_CONTACTO = env("WEBPUSH_CONTACTO", default="mailto:soporte@flotaagil.example")
# Solo se aceptan suscripciones de estos servicios de push (evita que el backend llame a cualquier URL).
WEBPUSH_SERVICIOS = env.list(
    "WEBPUSH_SERVICIOS",
    default=[
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "notify.windows.com",
        "push.apple.com",
    ],
)
# DC-44: versión vigente del aviso de privacidad. Al cambiarla, cada pasajero con cuenta la acepta otra vez.
AVISO_PRIVACIDAD_VERSION = env("AVISO_PRIVACIDAD_VERSION", default="2026-11")
# Correo de soporte de FlotaÁgil para los administradores (ingreso del panel). Vacío: no se muestra.
SOPORTE_CORREO = env("SOPORTE_CORREO", default="")
# DC-105: la migración de tarifas carga las 52 comunas de la RM (apps/tarifas/datos/) si no hay ninguna.
CARGAR_COMUNAS_AL_MIGRAR = env.bool("CARGAR_COMUNAS_AL_MIGRAR", default=True)
