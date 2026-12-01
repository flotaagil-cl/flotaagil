"""EMPRESA, CONFIGURACION_EMPRESA (DC-02) y USUARIO, según docs/diccionario-datos.md."""

from decimal import Decimal

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.contrib.postgres.fields import ArrayField
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models, transaction
from django.db.models import F, Q
from django.db.models.functions import Now

from apps.comun.validadores import validar_kebab, validar_no_vacio, validar_rut, validar_telefono_e164

from .paletas import PREDETERMINADA


class Plan(models.TextChoices):
    # DC-39: planes del modelo comercial del informe (CC-13). Antes BASICO y FLOTA_PLUS.
    INICIAL = "INICIAL", "Inicial"
    ESTANDAR = "ESTANDAR", "Estándar"
    AVANZADO = "AVANZADO", "Avanzado"


class Empresa(models.Model):
    rut = models.CharField(max_length=12, unique=True, validators=[validar_rut])
    razon_social = models.CharField(max_length=120, validators=[validar_no_vacio])
    # DC-01: identificador de la empresa en la URL del portal (/solicitar/<slug>).
    slug = models.CharField(max_length=50, unique=True, validators=[validar_kebab])
    plan = models.CharField(
        max_length=12, choices=Plan.choices, default=Plan.ESTANDAR, db_default=Plan.ESTANDAR
    )
    activa = models.BooleanField(default=True, db_default=True)
    # DC-51 (CC-22): módulo pagado con las cuentas de pasajero y convenio. Independiente del plan; solo lo
    # cambia el superusuario de la plataforma.
    modulo_cuentas = models.BooleanField(default=False, db_default=False)
    # CC-27 (DC-83): apariencia. `paleta` es una clave del catálogo; `logo`, la carpeta de la versión vigente
    # en el almacenamiento (NULL = logo de FlotaÁgil). Los edita el administrador desde el panel.
    paleta = models.CharField(max_length=12, default=PREDETERMINADA, db_default=PREDETERMINADA)
    logo = models.CharField(max_length=120, null=True, blank=True, editable=False)
    # CC-21 (DC-86): nombre de marca (vacío = razón social en encabezados) e iniciales (se muestran sin logo).
    nombre_marca = models.CharField(max_length=30, blank=True, default="", db_default="")
    iniciales = models.CharField(max_length=3, blank=True, default="", db_default="")
    creado_en = models.DateTimeField(db_default=Now(), editable=False)

    class Meta:
        db_table = "empresa"
        ordering = ["razon_social"]
        constraints = [
            models.CheckConstraint(condition=~Q(razon_social=""), name="empresa_razon_social_no_vacia"),
            models.CheckConstraint(condition=Q(plan__in=Plan.values), name="empresa_plan_valido"),
            models.CheckConstraint(
                condition=Q(slug__regex=r"^[a-z0-9]+(-[a-z0-9]+)*$"), name="empresa_slug_kebab"
            ),
        ]

    def __str__(self):
        return self.razon_social

    def save(self, *args, **kwargs):
        nueva = self._state.adding
        with transaction.atomic():
            super().save(*args, **kwargs)
            if nueva:
                ConfiguracionEmpresa.objects.create(empresa=self)

    @property
    def nombre_visible(self) -> str:
        """CC-21 (DC-86): el nombre de los encabezados y de los asuntos de los correos."""
        return self.nombre_marca or self.razon_social


def _minutos(defecto: int, minimo: int = 0):
    return models.PositiveSmallIntegerField(
        default=defecto, db_default=defecto, validators=[MinValueValidator(minimo)]
    )


def _coordenada(defecto: str, limite: int):
    return models.DecimalField(
        max_digits=9,
        decimal_places=6,
        default=Decimal(defecto),
        db_default=Decimal(defecto),
        validators=[MinValueValidator(-limite), MaxValueValidator(limite)],
    )


class ConfiguracionEmpresa(models.Model):
    """DC-02: parámetros configurables por empresa, con los valores por defecto del informe."""

    empresa = models.OneToOneField(
        Empresa, on_delete=models.CASCADE, primary_key=True, related_name="configuracion"
    )
    margen_nacional_min = _minutos(20)
    margen_internacional_min = _minutos(35)
    tolerancia_fila_min = _minutos(10)
    espera_no_presentacion_min = _minutos(15)
    expiracion_verificacion_min = _minutos(15, minimo=1)
    # DC-10: anticipación mínima de una solicitud del portal respecto de la hora de recogida.
    anticipacion_minima_min = _minutos(30)
    # DC-16: precisión máxima (m) de una posición para marcar EN_ZONA por geocerca (PoC H-3, A7).
    precision_geocerca_m = _minutos(50, minimo=1)
    # DC-19: horas desde el fin del viaje en que un número suelto cuenta como respuesta a la encuesta.
    encuesta_vigencia_horas = _minutos(24, minimo=1)
    # DC-22: monitoreo de vuelos (HU-27).
    consulta_vuelo_desde_min = _minutos(180, minimo=1)
    consulta_vuelo_cada_min = _minutos(30, minimo=1)
    consulta_vuelo_final_cada_min = _minutos(10, minimo=1)
    consulta_vuelo_final_ventana_min = _minutos(60)
    cambio_eta_min = _minutos(15, minimo=1)
    # DC-42 (HU-39): antelación sugerida de la recogida respecto del vuelo de salida (editable al pedir).
    antelacion_vuelo_nacional_min = _minutos(120)
    antelacion_vuelo_internacional_min = _minutos(180)
    # DC-33: antigüedad máxima de la hora real de una reserva de contingencia (HU-32).
    contingencia_max_dias = _minutos(7, minimo=1)
    # DC-53 (CC-22): plazo para confirmar la reserva pública por correo: hasta estas horas antes de la
    # recogida, o este plazo corto si al enviar falta menos.
    confirmacion_antes_horas = _minutos(24, minimo=1)
    confirmacion_plazo_corto_min = _minutos(60, minimo=1)
    # DC-59 (HU-60): antispam de los formularios públicos, por hora, y cierre de las «Sin confirmar».
    reserva_publica_max_ip_hora = _minutos(20, minimo=1)
    reserva_publica_max_correo_hora = _minutos(5, minimo=1)
    reserva_publica_max_convenio_hora = _minutos(30, minimo=1)
    cierre_no_confirmada_horas = _minutos(2, minimo=1)
    # CC-23 (DC-75): pase de convenio con correo + clave en el portal base. Fallos seguidos antes del bloqueo
    # temporal, minutos de bloqueo, vigencia del pase y personas por solicitud (supuestos configurables).
    convenio_pase_max_fallos = _minutos(5, minimo=1)
    convenio_pase_bloqueo_min = _minutos(15, minimo=1)
    convenio_pase_vigencia_min = _minutos(120, minimo=1)
    convenio_max_personas = _minutos(10, minimo=1)
    # DC-62 (CC-19, HU-66): botones de emergencia del portal («Llamar a la central», `tel:`, y «WhatsApp de la
    # central», `wa.me`). Vacíos, el botón no se muestra.
    telefono_central = models.CharField(
        max_length=16, blank=True, default="", validators=[validar_telefono_e164]
    )
    whatsapp_central = models.CharField(
        max_length=16, blank=True, default="", validators=[validar_telefono_e164]
    )
    # Zona de operación: rectángulo aproximado de la Región Metropolitana por defecto.
    zona_lat_min = _coordenada("-34.300000", 90)
    zona_lat_max = _coordenada("-32.920000", 90)
    zona_lon_min = _coordenada("-71.720000", 180)
    zona_lon_max = _coordenada("-69.770000", 180)

    class Meta:
        db_table = "configuracion_empresa"
        verbose_name = "configuración de empresa"
        verbose_name_plural = "configuraciones de empresa"
        constraints = [
            models.CheckConstraint(condition=Q(zona_lat_min__lt=F("zona_lat_max")), name="zona_lat_ordenada"),
            models.CheckConstraint(condition=Q(zona_lon_min__lt=F("zona_lon_max")), name="zona_lon_ordenada"),
            models.CheckConstraint(
                condition=Q(expiracion_verificacion_min__gte=1), name="expiracion_verificacion_positiva"
            ),
        ]

    def __str__(self):
        return f"Configuración de {self.empresa}"

    def numeros_central(self) -> dict:
        """HU-49 (DC-80): números de la central para los botones de contacto. El WhatsApp vacío usa el
        teléfono de la central, que es un celular (decisión de Renato del 2026-11-24). Sin número, null."""
        telefono = self.telefono_central or None
        return {"telefono": telefono, "whatsapp": self.whatsapp_central or telefono}

    def contiene(self, lat: float, lon: float) -> bool:
        """¿El punto está dentro de la zona de operación de la empresa?"""
        return float(self.zona_lat_min) <= lat <= float(self.zona_lat_max) and float(
            self.zona_lon_min
        ) <= lon <= float(self.zona_lon_max)


class Rol(models.TextChoices):
    ADMINISTRADOR = "ADMINISTRADOR", "Administrador"
    DESPACHADOR = "DESPACHADOR", "Despachador"
    CONDUCTOR = "CONDUCTOR", "Conductor"
    # DC-34 (HU-33): cuentas web de la empresa cliente (HU-34) y del pasajero (HU-35).
    CONVENIO = "CONVENIO", "Convenio"
    PASAJERO = "PASAJERO", "Pasajero"


class Modulo(models.TextChoices):
    """HU-75 (CC-24, DC-79): módulos del panel que el administrador activa a cada despachador.
    Inicio siempre está; Usuarios es solo del administrador y no es un módulo activable."""

    MAPA = "MAPA", "Mapa"
    RESERVAS = "RESERVAS", "Reservas"
    VUELOS = "VUELOS", "Vuelos de hoy"
    CHAT = "CHAT", "Chat"
    CONVENIOS = "CONVENIOS", "Convenios"
    VEHICULOS = "VEHICULOS", "Vehículos"
    CONDUCTORES = "CONDUCTORES", "Conductores"
    CAJA = "CAJA", "Cierre de caja"
    REPORTES = "REPORTES", "Reportes"
    CONFIGURACION = "CONFIGURACION", "Configuración"
    # CC-28 (HU-81): no viene activo por defecto; el administrador lo da a cada despachador.
    TARIFAS = "TARIFAS", "Tarifas"


# Los que el despachador tenía antes de HU-75: con ellos parte todo despachador nuevo o existente.
MODULOS_DESPACHADOR = (Modulo.MAPA, Modulo.RESERVAS, Modulo.VUELOS, Modulo.CHAT, Modulo.CONVENIOS)


def modulos_por_defecto() -> list[str]:
    return [str(m) for m in MODULOS_DESPACHADOR]


def modulos_efectivos(usuario) -> list[str]:
    """HU-75: los módulos que el usuario puede usar, en el orden del menú."""
    return [str(m) for m in Modulo if usuario.tiene_modulo(m)]


class UsuarioManager(BaseUserManager):
    use_in_migrations = True

    def create_user(self, email, password=None, **campos):
        if not email:
            raise ValueError("El usuario necesita un email.")
        usuario = self.model(email=self.normalize_email(email).lower(), **campos)
        usuario.set_password(password)
        usuario.save(using=self._db)
        return usuario

    def create_superuser(self, email, password=None, **campos):
        campos.setdefault("rol", Rol.ADMINISTRADOR)
        campos.update(is_staff=True, is_superuser=True)
        return self.create_user(email, password, **campos)


class Usuario(AbstractBaseUser, PermissionsMixin):
    """USUARIO del Anexo D. Las columnas técnicas de Django (last_login, is_superuser, is_staff y
    las tablas de grupos y permisos) están documentadas en DC-04."""

    empresa = models.ForeignKey(Empresa, on_delete=models.PROTECT, related_name="usuarios")
    nombre = models.CharField(max_length=80, validators=[validar_no_vacio])
    email = models.EmailField(max_length=120, unique=True)
    # Django guarda el hash PBKDF2-SHA256 con salt en «password»; la columna se llama como en el Anexo D.
    password = models.CharField(max_length=128, db_column="password_hash")
    rol = models.CharField(max_length=14, choices=Rol.choices)
    activo = models.BooleanField(default=True, db_default=True)
    intentos_fallidos = models.PositiveSmallIntegerField(
        default=0, db_default=0, validators=[MaxValueValidator(5)]
    )
    bloqueado_hasta = models.DateTimeField(null=True, blank=True)
    # DC-14: contraseña temporal generada por el administrador. Mientras esté activo, la API solo permite
    # cambiar la contraseña y cerrar sesión (403 cambio_password_requerido). La temporal vence a las
    # PASSWORD_TEMPORAL_HORAS si no se usa para cambiarla.
    debe_cambiar_password = models.BooleanField(default=False, db_default=False)
    password_temporal_vence = models.DateTimeField(null=True, blank=True)
    is_staff = models.BooleanField(default=False, db_default=False)
    # DC-79 (HU-75): módulos activos del despachador. El administrador siempre tiene todos; en los demás
    # roles no se usa.
    modulos = ArrayField(
        models.CharField(max_length=14, choices=Modulo.choices),
        default=modulos_por_defecto,
        blank=True,
    )

    objects = UsuarioManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = ["nombre", "empresa", "rol"]

    class Meta:
        db_table = "usuario"
        ordering = ["nombre"]
        constraints = [
            models.CheckConstraint(condition=Q(rol__in=Rol.values), name="usuario_rol_valido"),
            models.CheckConstraint(
                condition=Q(intentos_fallidos__lte=5), name="usuario_intentos_fallidos_max_5"
            ),
            models.CheckConstraint(condition=~Q(nombre=""), name="usuario_nombre_no_vacio"),
        ]

    def __str__(self):
        return f"{self.nombre} <{self.email}>"

    def tiene_modulo(self, *modulos: str) -> bool:
        """HU-75: el administrador, siempre; el despachador, si tiene alguno de esos módulos activo."""
        if self.rol == Rol.ADMINISTRADOR:
            return True
        return self.rol == Rol.DESPACHADOR and any(m in self.modulos for m in modulos)

    @property
    def is_active(self):
        """Django usa is_active; en el Anexo D la columna es «activo» (DC-04)."""
        return self.activo
