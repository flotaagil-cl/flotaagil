"""CC-28 (HU-81, DC-87 a DC-97): tarifas de la empresa.

Cada empresa edita un borrador (a lo más uno) que copia la versión vigente y lo publica (HU-82). Todo lo que
calcula el precio cuelga de una versión: zonas, precios fijos, reglas, recargos, peajes y política de cobro.
Las comunas son un catálogo compartido. Montos siempre en pesos chilenos enteros; porcentajes enteros.

En las condiciones y las fórmulas, una zona se nombra por su nombre (único en la versión) y una comuna por su
código CUT: así la copia de una versión no tiene que reescribir referencias.
"""

from django.contrib.gis.db import models as gis
from django.contrib.postgres.fields import ArrayField
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Now

from apps.comun.validadores import validar_no_vacio

MONTO_MAXIMO = 10_000_000


def _monto(**opciones):
    return models.PositiveIntegerField(validators=[MaxValueValidator(MONTO_MAXIMO)], **opciones)


class EstadoVersion(models.TextChoices):
    BORRADOR = "BORRADOR", "Borrador"
    PROGRAMADA = "PROGRAMADA", "Programada"
    VIGENTE = "VIGENTE", "Vigente"
    ARCHIVADA = "ARCHIVADA", "Archivada"


class VersionTarifa(models.Model):
    """VERSION_TARIFA (DC-97). Única por número dentro de la empresa."""

    empresa = models.ForeignKey("cuentas.Empresa", on_delete=models.PROTECT, related_name="versiones_tarifa")
    numero = models.PositiveIntegerField()
    estado = models.CharField(max_length=10, choices=EstadoVersion.choices, default=EstadoVersion.BORRADOR)
    vigente_desde = models.DateTimeField(null=True, blank=True)
    usar_precios_fijos = models.BooleanField(default=True, db_default=True)
    nota = models.CharField(max_length=200, blank=True, default="")
    # Pulido de Tarifas (DC-106): claves de los avisos marcados «Es intencional» en esta versión. La clave
    # sale del texto del aviso: si cambia lo que lo produce, cambia la clave y el aviso vuelve a mostrarse.
    avisos_aceptados = models.JSONField(default=list, blank=True)
    creada_por = models.ForeignKey(
        "cuentas.Usuario", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    creada_en = models.DateTimeField(db_default=Now(), editable=False)
    publicada_por = models.ForeignKey(
        "cuentas.Usuario", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    publicada_en = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "version_tarifa"
        ordering = ["-numero"]
        constraints = [
            models.UniqueConstraint(fields=["empresa", "numero"], name="version_tarifa_numero_unico"),
            models.CheckConstraint(
                condition=Q(estado__in=EstadoVersion.values), name="version_tarifa_estado_valido"
            ),
            *(
                models.UniqueConstraint(
                    fields=["empresa"], condition=Q(estado=estado), name=f"version_tarifa_un_{estado.lower()}"
                )
                for estado in (EstadoVersion.BORRADOR, EstadoVersion.PROGRAMADA, EstadoVersion.VIGENTE)
            ),
        ]

    def __str__(self):
        return f"Tarifa v{self.numero} ({self.get_estado_display()})"


class Comuna(models.Model):
    """COMUNA (DC-88): catálogo compartido entre empresas, con su polígono para ubicar un punto."""

    codigo = models.CharField(max_length=5, unique=True, help_text="Código Único Territorial (CUT)")
    nombre = models.CharField(max_length=60)
    region = models.CharField(max_length=60)
    geometria = gis.MultiPolygonField(srid=4326, null=True, blank=True)

    class Meta:
        db_table = "comuna"
        ordering = ["nombre"]

    def __str__(self):
        return self.nombre


class TipoZona(models.TextChoices):
    COMUNAS = "COMUNAS", "Por comunas"
    AREA = "AREA", "Zona dibujada en el mapa"


class Zona(models.Model):
    """ZONA: un grupo de comunas o un área. El área reutiliza una geocerca de la empresa (DC-99)."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="zonas")
    nombre = models.CharField(max_length=60, validators=[validar_no_vacio])
    tipo = models.CharField(max_length=8, choices=TipoZona.choices)
    comunas = models.ManyToManyField(Comuna, blank=True, related_name="+")
    geocerca = models.ForeignKey(
        "aeropuerto.Geocerca", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )

    class Meta:
        db_table = "zona"
        ordering = ["nombre"]
        constraints = [
            models.UniqueConstraint(fields=["version", "nombre"], name="zona_nombre_unico"),
            models.CheckConstraint(
                condition=Q(tipo=TipoZona.COMUNAS, geocerca__isnull=True)
                | Q(tipo=TipoZona.AREA, geocerca__isnull=False),
                name="zona_area_con_geocerca",
            ),
        ]

    def __str__(self):
        return self.nombre


class TipoRecargo(models.TextChoices):
    FIJO = "FIJO", "Monto fijo"
    PORCENTAJE = "PORCENTAJE", "Porcentaje del precio base"
    POR_UNIDAD = "POR_UNIDAD", "Por unidad"
    POR_MINUTO = "POR_MINUTO", "Por minuto"
    POR_KM = "POR_KM", "Por km"
    COSTO_REAL = "COSTO_REAL", "Costo real"


class AplicaRecargo(models.TextChoices):
    AUTOMATICO = "AUTOMATICO", "Automático"
    DESPACHO = "DESPACHO", "Despacho"
    PASAJERO = "PASAJERO", "Pasajero"
    CONDUCTOR = "CONDUCTOR", "Conductor"


class UnidadRecargo(models.TextChoices):
    MALETAS = "MALETAS", "Maletas"
    PASAJEROS = "PASAJEROS", "Pasajeros"


class Recargo(models.Model):
    """RECARGO. `valor` es pesos, salvo PORCENTAJE (porcentaje entero) y COSTO_REAL (lo ingresa quien lo
    aplica). POR_UNIDAD cobra sobre `cantidad_incluida` unidades; POR_MINUTO, desde esos minutos."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="recargos")
    nombre = models.CharField(max_length=60, validators=[validar_no_vacio])
    tipo = models.CharField(max_length=10, choices=TipoRecargo.choices)
    valor = _monto(default=0)
    unidad = models.CharField(max_length=10, choices=UnidadRecargo.choices, null=True, blank=True)
    cantidad_incluida = models.PositiveSmallIntegerField(default=0)
    aplica = models.CharField(max_length=10, choices=AplicaRecargo.choices)
    condiciones = models.JSONField(default=list, blank=True)
    tope = _monto(null=True, blank=True)
    visible_pasajero = models.BooleanField(default=True)
    requiere_comprobante = models.BooleanField(default=False)
    activo = models.BooleanField(default=True)
    orden = models.PositiveSmallIntegerField(default=0)

    class Meta:
        db_table = "recargo"
        ordering = ["orden", "id"]
        constraints = [
            models.UniqueConstraint(fields=["version", "nombre"], name="recargo_nombre_unico"),
            models.CheckConstraint(
                condition=~Q(tipo=TipoRecargo.POR_UNIDAD) | Q(unidad__isnull=False),
                name="recargo_por_unidad_con_unidad",
            ),
            models.CheckConstraint(
                condition=~Q(tipo=TipoRecargo.PORCENTAJE) | Q(valor__lte=1000),
                name="recargo_porcentaje_razonable",
            ),
        ]

    def __str__(self):
        return self.nombre


def _lugar(prefijo: str):
    """Origen o destino: una comuna o una zona, exactamente una de las dos."""
    return {
        f"{prefijo}_comuna": models.ForeignKey(
            Comuna, on_delete=models.PROTECT, null=True, blank=True, related_name="+"
        ),
        f"{prefijo}_zona": models.ForeignKey(
            Zona, on_delete=models.CASCADE, null=True, blank=True, related_name="+"
        ),
    }


def _un_lugar(prefijo: str, tabla: str) -> models.CheckConstraint:
    return models.CheckConstraint(
        condition=Q(**{f"{prefijo}_comuna__isnull": False, f"{prefijo}_zona__isnull": True})
        | Q(**{f"{prefijo}_comuna__isnull": True, f"{prefijo}_zona__isnull": False}),
        name=f"{tabla}_{prefijo}_comuna_o_zona",
    )


class PrecioFijo(models.Model):
    """PRECIO_FIJO: el precio de una ruta. El de una categoría gana sobre el de «Todos» (categoría vacía)."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="precios_fijos")
    origen_comuna, origen_zona = _lugar("origen").values()
    destino_comuna, destino_zona = _lugar("destino").values()
    precio = _monto()
    ambos_sentidos = models.BooleanField(default=True)
    categoria = models.ForeignKey(
        "flota.CategoriaVehiculo", on_delete=models.PROTECT, null=True, blank=True, related_name="+"
    )
    recargos = models.ManyToManyField(Recargo, blank=True, related_name="+")

    class Meta:
        db_table = "precio_fijo"
        ordering = ["id"]
        constraints = [
            _un_lugar("origen", "precio_fijo"),
            _un_lugar("destino", "precio_fijo"),
            models.UniqueConstraint(
                fields=[
                    "version",
                    "origen_comuna",
                    "origen_zona",
                    "destino_comuna",
                    "destino_zona",
                    "categoria",
                ],
                nulls_distinct=False,
                name="precio_fijo_ruta_unica",
            ),
        ]

    def __str__(self):
        origen, destino = self.origen_comuna or self.origen_zona, self.destino_comuna or self.destino_zona
        return f"{origen} → {destino}: {self.precio}"


class Formula(models.TextChoices):
    FIJO = "FIJO", "Monto fijo"
    TABLA = "TABLA", "Tabla de rutas"
    KM = "KM", "Por km"
    TIEMPO = "TIEMPO", "Por minuto"
    KM_TIEMPO = "KM_TIEMPO", "Por km y minuto"
    TRAMOS = "TRAMOS", "Por tramos de km"
    POR_HORA = "POR_HORA", "Por hora"
    HEREDADA = "HEREDADA", "Lo que corresponda, más o menos un %"


class TipoDescuento(models.TextChoices):
    PORCENTAJE = "PORCENTAJE", "Porcentaje"
    MONTO = "MONTO", "Monto"


class Regla(models.Model):
    """REGLA: condiciones (deben cumplirse todas) y una fórmula. La regla general no tiene condiciones, no se
    borra y va siempre al final (una por versión). `redondeo` vacío usa el de la política de cobro."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="reglas")
    orden = models.PositiveSmallIntegerField(default=0)
    nombre = models.CharField(max_length=80, validators=[validar_no_vacio])
    nombre_publico = models.CharField(max_length=80, blank=True, default="")
    activa = models.BooleanField(default=True)
    pasa_sobre_precios_fijos = models.BooleanField(default=False)
    es_general = models.BooleanField(default=False)
    vigente_desde = models.DateField(null=True, blank=True)
    vigente_hasta = models.DateField(null=True, blank=True)
    condiciones = models.JSONField(default=list, blank=True)
    formula = models.CharField(max_length=10, choices=Formula.choices)
    parametros = models.JSONField(default=dict, blank=True)
    minimo = _monto(null=True, blank=True)
    maximo = _monto(null=True, blank=True)
    redondeo = models.PositiveIntegerField(null=True, blank=True, validators=[MaxValueValidator(10_000)])
    descuento_tipo = models.CharField(max_length=10, choices=TipoDescuento.choices, null=True, blank=True)
    descuento_valor = _monto(null=True, blank=True)
    recargos = models.ManyToManyField(Recargo, blank=True, related_name="+")

    class Meta:
        db_table = "regla"
        ordering = ["es_general", "orden", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["version"], condition=Q(es_general=True), name="regla_una_general"
            ),
            models.CheckConstraint(
                condition=Q(es_general=False)
                | Q(condiciones=[], pasa_sobre_precios_fijos=False, activa=True),
                name="regla_general_sin_condiciones",
            ),
            models.CheckConstraint(
                condition=Q(minimo__isnull=True) | Q(maximo__isnull=True) | Q(minimo__lte=models.F("maximo")),
                name="regla_minimo_hasta_maximo",
            ),
            models.CheckConstraint(
                condition=Q(vigente_desde__isnull=True)
                | Q(vigente_hasta__isnull=True)
                | Q(vigente_desde__lte=models.F("vigente_hasta")),
                name="regla_vigencia_ordenada",
            ),
            models.CheckConstraint(
                condition=Q(descuento_tipo__isnull=True, descuento_valor__isnull=True)
                | Q(descuento_tipo__isnull=False, descuento_valor__isnull=False),
                name="regla_descuento_completo",
            ),
        ]

    def __str__(self):
        return self.nombre


class ModoPeajes(models.TextChoices):
    INCLUIDOS = "INCLUIDOS", "Incluidos en el precio"
    ESTIMADOS = "ESTIMADOS", "Estimados según la ruta"
    COSTO_REAL = "COSTO_REAL", "Costo real que ingresa el conductor"
    FIJO = "FIJO", "Monto fijo por viaje"


class PagaPeajes(models.TextChoices):
    PASAJERO = "PASAJERO", "El pasajero"
    EMPRESA = "EMPRESA", "La empresa"


class ReembolsoPeajes(models.TextChoices):
    DESCUENTO_EN_CAJA = "DESCUENTO_EN_CAJA", "Se descuenta en el cierre de caja"
    PAGO_APARTE = "PAGO_APARTE", "Se paga aparte"


class PoliticaPeajes(models.Model):
    """POLITICA_PEAJES: una por versión."""

    version = models.OneToOneField(VersionTarifa, on_delete=models.CASCADE, related_name="politica_peajes")
    modo = models.CharField(max_length=10, choices=ModoPeajes.choices, default=ModoPeajes.INCLUIDOS)
    monto_fijo = _monto(null=True, blank=True)
    condiciones = models.JSONField(default=list, blank=True)
    paga = models.CharField(max_length=8, choices=PagaPeajes.choices, default=PagaPeajes.PASAJERO)
    reembolso = models.CharField(
        max_length=17, choices=ReembolsoPeajes.choices, default=ReembolsoPeajes.DESCUENTO_EN_CAJA
    )
    tope_sin_aprobacion = _monto(null=True, blank=True)
    requiere_comprobante = models.BooleanField(default=False)

    class Meta:
        db_table = "politica_peajes"
        constraints = [
            models.CheckConstraint(
                condition=~Q(modo=ModoPeajes.FIJO) | Q(monto_fijo__isnull=False),
                name="politica_peajes_fijo_con_monto",
            )
        ]

    def __str__(self):
        return f"Peajes de la tarifa {self.version_id}"


class Portico(models.Model):
    """PORTICO: valor en horario normal, punta y saturación (DC-91)."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="porticos")
    nombre = models.CharField(max_length=80, validators=[validar_no_vacio])
    valor_normal = _monto()
    valor_punta = _monto()
    valor_saturacion = _monto()

    class Meta:
        db_table = "portico"
        ordering = ["nombre"]
        constraints = [models.UniqueConstraint(fields=["version", "nombre"], name="portico_nombre_unico")]

    def __str__(self):
        return self.nombre


class TramoPeaje(models.Model):
    """TRAMO_PEAJE (DC-91): los pórticos que usa un viaje entre dos zonas, en cualquier sentido."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="tramos_peaje")
    zona_a = models.ForeignKey(Zona, on_delete=models.CASCADE, related_name="+")
    zona_b = models.ForeignKey(Zona, on_delete=models.CASCADE, related_name="+")
    porticos = models.ManyToManyField(Portico, related_name="tramos")

    class Meta:
        db_table = "tramo_peaje"
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["version", "zona_a", "zona_b"], name="tramo_peaje_unico")
        ]

    def __str__(self):
        return f"{self.zona_a} ↔ {self.zona_b}"


class TipoFranja(models.TextChoices):
    PUNTA = "PUNTA", "Punta"
    SATURACION = "SATURACION", "Saturación"


class FranjaPeaje(models.Model):
    """FRANJA_PEAJE (DC-91): fuera de toda franja rige el valor normal. `dias`: 0 = lunes … 6 = domingo."""

    version = models.ForeignKey(VersionTarifa, on_delete=models.CASCADE, related_name="franjas_peaje")
    dias = ArrayField(models.PositiveSmallIntegerField(validators=[MaxValueValidator(6)]), size=7)
    desde = models.TimeField()
    hasta = models.TimeField()
    tipo = models.CharField(max_length=10, choices=TipoFranja.choices)

    class Meta:
        db_table = "franja_peaje"
        ordering = ["desde", "id"]
        constraints = [
            models.CheckConstraint(condition=Q(desde__lt=models.F("hasta")), name="franja_desde_antes")
        ]

    def __str__(self):
        return f"{self.get_tipo_display()} {self.desde:%H:%M}-{self.hasta:%H:%M}"


class FuenteKm(models.TextChoices):
    GPS = "GPS", "Km y minutos reales del viaje"
    DESPACHADOR = "DESPACHADOR", "Km y minutos que ingresa el despachador"


class AjusteConductor(models.TextChoices):
    NINGUNO = "NINGUNO", "No puede cambiar el monto"
    CON_MOTIVO = "CON_MOTIVO", "Lo ajusta con motivo"
    LIBRE = "LIBRE", "Lo escribe libre"


MOTIVOS_AJUSTE = [
    "Peaje distinto al estimado",
    "Tiempo de espera",
    "Desvío pedido por el pasajero",
    "Descuento autorizado",
]


def _motivos_por_defecto():
    return list(MOTIVOS_AJUSTE)


class PoliticaCobro(models.Model):
    """POLITICA_COBRO: una por versión. Con `fuente_km` = GPS el precio de las reglas por km o tiempo se
    fija al finalizar; con DESPACHADOR, al confirmar (DC-89). Los precios fijos siempre, al confirmar."""

    version = models.OneToOneField(VersionTarifa, on_delete=models.CASCADE, related_name="politica_cobro")
    fuente_km = models.CharField(max_length=11, choices=FuenteKm.choices, default=FuenteKm.DESPACHADOR)
    ajuste_conductor = models.CharField(
        max_length=10, choices=AjusteConductor.choices, default=AjusteConductor.CON_MOTIVO
    )
    tope_ajuste = _monto(default=5000)
    redondeo = models.PositiveIntegerField(default=0, validators=[MaxValueValidator(10_000)])
    despachador_puede_publicar = models.BooleanField(default=False)
    motivos_ajuste = models.JSONField(default=_motivos_por_defecto)
    espera_aprobacion_min = models.PositiveSmallIntegerField(
        default=5, validators=[MinValueValidator(1), MaxValueValidator(120)]
    )
    # DC-103: el pasajero ve lo que se le cobrará (formulario, portal, convenios y correo). Apagado de inicio.
    mostrar_precio_pasajero = models.BooleanField(default=False, db_default=False)

    class Meta:
        db_table = "politica_cobro"

    def __str__(self):
        return f"Cobro de la tarifa {self.version_id}"


class FeriadoEmpresa(models.Model):
    """FERIADO_EMPRESA (DC-92): días feriados propios de la empresa, además de los nacionales."""

    empresa = models.ForeignKey("cuentas.Empresa", on_delete=models.CASCADE, related_name="feriados")
    fecha = models.DateField()
    nombre = models.CharField(max_length=60, validators=[validar_no_vacio])

    class Meta:
        db_table = "feriado_empresa"
        ordering = ["fecha"]
        constraints = [
            models.UniqueConstraint(fields=["empresa", "fecha"], name="feriado_empresa_fecha_unica")
        ]

    def __str__(self):
        return f"{self.fecha:%d-%m-%Y} {self.nombre}"
