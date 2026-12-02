from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.comun.validadores import (
    normalizar_rut,
    normalizar_telefono,
    validar_rut,
    validar_telefono_e164,
    validar_vuelo_iata,
)
from apps.cuentas.models import Empresa
from apps.reservas.models import MAX_PASAJEROS, Sentido, TipoVuelo
from apps.reservas.precio_pasajero import PrecioPasajeroSerializer
from apps.reservas.serializers import coordenadas_de_sugerencia, normalizar_numero_vuelo, numero_de_salida


class CentralPublicaSerializer(serializers.Serializer):
    """HU-49 (DC-62, DC-80): «Llamar a la central» y «WhatsApp de la central»; null si no hay número."""

    telefono = serializers.CharField(allow_null=True)
    whatsapp = serializers.CharField(allow_null=True)


class EmpresaPublicaSerializer(serializers.ModelSerializer):
    anticipacion_minima_min = serializers.IntegerField(source="configuracion.anticipacion_minima_min")
    expiracion_verificacion_min = serializers.IntegerField(source="configuracion.expiracion_verificacion_min")
    margen_nacional_min = serializers.IntegerField(
        source="configuracion.margen_nacional_min",
        help_text="Minutos que se suman a la llegada del vuelo cuando no se indica la recogida (RN-17).",
    )
    antelacion_vuelo_nacional_min = serializers.IntegerField(
        source="configuracion.antelacion_vuelo_nacional_min",
        help_text="Al aeropuerto: minutos antes de un vuelo nacional para la recogida sugerida (DC-42).",
    )
    antelacion_vuelo_internacional_min = serializers.IntegerField(
        source="configuracion.antelacion_vuelo_internacional_min",
        help_text="Al aeropuerto: minutos antes de un vuelo internacional para la recogida sugerida (DC-42).",
    )
    convenio_max_personas = serializers.IntegerField(
        source="configuracion.convenio_max_personas",
        help_text="CC-23: personas por solicitud con pase de convenio (vehículos separados).",
    )
    capacidad_maxima = serializers.SerializerMethodField(
        help_text="Pasajeros por viaje: el vehículo más grande de la empresa; 4 sin vehículos (DC-43)."
    )
    central = serializers.SerializerMethodField(
        help_text="HU-49 (DC-80): contacto de la central para las pantallas de error del portal."
    )

    class Meta:
        model = Empresa
        fields = [
            "razon_social",
            "slug",
            "modulo_cuentas",  # DC-51: con el módulo, portal con cuenta; sin él, formularios públicos
            "anticipacion_minima_min",
            "expiracion_verificacion_min",
            "margen_nacional_min",
            "antelacion_vuelo_nacional_min",
            "antelacion_vuelo_internacional_min",
            "capacidad_maxima",
            "convenio_max_personas",
            "central",
        ]

    @extend_schema_field(CentralPublicaSerializer)
    def get_central(self, empresa) -> dict:
        return empresa.configuracion.numeros_central()

    def get_capacidad_maxima(self, empresa) -> int:
        from .servicios import capacidad_maxima

        return capacidad_maxima(empresa)


class VueloLlegadaSerializer(serializers.Serializer):
    numero = serializers.CharField(max_length=8, help_text="Código IATA, p. ej. LA123 o H2 456.")
    hora_llegada = serializers.DateTimeField(
        required=False, help_text="Hora programada de llegada del vuelo. Obligatoria si no viene `fecha`."
    )
    fecha = serializers.DateField(
        required=False,
        help_text="HU-39: día de llegada; la hora la da la API de vuelos. Si no responde, se pide la hora.",
    )

    def validate_numero(self, valor):
        numero = " ".join(valor.upper().split())
        validar_vuelo_iata(numero)
        return numero

    def validate(self, datos):
        if "hora_llegada" not in datos and "fecha" not in datos:
            raise serializers.ValidationError({"fecha": "Indica la fecha del vuelo."})
        return datos


class VueloSalidaSerializer(serializers.Serializer):
    """HU-39: vuelo de salida en los viajes al aeropuerto (DC-42)."""

    hora = serializers.DateTimeField(help_text="Hora de salida del vuelo.")
    tipo = serializers.ChoiceField(choices=TipoVuelo.choices)
    numero = numero_de_salida()  # HU-69

    def validate_numero(self, valor):
        return normalizar_numero_vuelo(valor)


class SolicitudSerializer(serializers.Serializer):
    """HU-19: solicitud de viaje sin cuenta."""

    nombre = serializers.CharField(max_length=80)
    telefono = serializers.CharField(
        max_length=24, help_text="WhatsApp en formato E.164, p. ej. +56912345678."
    )
    origen_dir = serializers.CharField(max_length=200)
    destino_dir = serializers.CharField(max_length=200)
    # HU-71: coordenadas de la sugerencia elegida (opcionales; si no, se geocodifica al guardar).
    origen_coordenadas = coordenadas_de_sugerencia()
    destino_coordenadas = coordenadas_de_sugerencia()
    recogida_en = serializers.DateTimeField(
        required=False,
        allow_null=True,
        help_text="Obligatoria, salvo en viajes desde el aeropuerto con vuelo: ahí se calcula si no viene.",
    )
    sentido = serializers.ChoiceField(
        choices=Sentido.choices,
        required=False,
        help_text="Si no viene: DESDE_AEROPUERTO cuando hay vuelo, URBANO si no.",
    )
    vuelo = VueloLlegadaSerializer(required=False, help_text="Solo para viajes desde el aeropuerto.")
    vuelo_salida = VueloSalidaSerializer(required=False, help_text="Solo para viajes al aeropuerto (HU-39).")
    lo_antes_posible = serializers.BooleanField(
        required=False,
        help_text="HU-39: recogida ahora + la anticipación mínima (DC-10); ignora `recogida_en`.",
    )
    pasajeros = serializers.IntegerField(
        required=False,
        min_value=1,
        max_value=MAX_PASAJEROS,
        help_text="Titular más acompañantes; no supera la capacidad de la flota (DC-43).",
    )
    maletas = serializers.IntegerField(required=False, min_value=0, max_value=20)
    acepta_privacidad = serializers.BooleanField()
    acepta_whatsapp = serializers.BooleanField()
    # Campo trampa para bots: el formulario lo oculta; una persona lo deja vacío.
    sitio_web = serializers.CharField(required=False, allow_blank=True, write_only=True)

    def validate_nombre(self, valor):
        valor = valor.strip()
        if not valor:
            raise serializers.ValidationError("Ingresa tu nombre.")
        return valor

    def validate_telefono(self, valor):
        telefono = normalizar_telefono(valor)
        validar_telefono_e164(telefono)
        return telefono

    def validate_acepta_privacidad(self, valor):
        if not valor:
            raise serializers.ValidationError("Debes aceptar el aviso de privacidad.")
        return valor

    def validate_acepta_whatsapp(self, valor):
        if not valor:
            raise serializers.ValidationError(
                "Debes aceptar los avisos por WhatsApp para confirmar tu viaje."
            )
        return valor

    def validate(self, datos):
        for campo in ("origen_dir", "destino_dir"):
            datos[campo] = datos[campo].strip()
            if not datos[campo]:
                raise serializers.ValidationError({campo: "Ingresa la dirección."})
        if datos.get("recogida_en") is None or datos.get("lo_antes_posible"):
            datos.pop("recogida_en", None)  # null del formulario = no informada
        vuelo = datos.get("vuelo")
        salida = datos.get("vuelo_salida")
        sentido = datos.setdefault("sentido", Sentido.DESDE_AEROPUERTO if vuelo else Sentido.URBANO)
        if vuelo and sentido != Sentido.DESDE_AEROPUERTO:
            raise serializers.ValidationError(
                {"vuelo": "El vuelo solo se informa en viajes desde el aeropuerto (llegadas)."}
            )
        if salida and sentido != Sentido.HACIA_AEROPUERTO:
            raise serializers.ValidationError(
                {"vuelo_salida": "El vuelo de salida solo se informa en viajes al aeropuerto."}
            )
        calculada = datos.get("lo_antes_posible") or (vuelo and sentido == Sentido.DESDE_AEROPUERTO) or salida
        if "recogida_en" not in datos and not calculada:
            raise serializers.ValidationError({"recogida_en": "Indica la fecha y hora de recogida."})
        return datos


class SolicitudRespuestaSerializer(serializers.Serializer):
    estado = serializers.CharField()
    # DC-103: lo que se le cobrará, si la empresa lo muestra (en vehículos separados, el de cada vehículo).
    precio = PrecioPasajeroSerializer(allow_null=True, required=False, default=None)
    recogida_en = serializers.DateTimeField()
    expira_en = serializers.DateTimeField(
        allow_null=True,
        help_text="Plazo para confirmar por WhatsApp (RN-06). NULL si el teléfono ya estaba verificado "
        "(DC-31): la reserva queda SOLICITADO sin pedir confirmación.",
    )
    mensaje = serializers.CharField()


class CrearCuentaSerializer(serializers.Serializer):
    """HU-35: cuenta opcional del pasajero en la empresa del portal."""

    nombre = serializers.CharField(max_length=80)
    telefono = serializers.CharField(
        max_length=24, help_text="Teléfono de contacto en formato E.164, p. ej. +56912345678 (sin verificar)."
    )
    email = serializers.EmailField(max_length=120)
    password = serializers.CharField(max_length=128, write_only=True)
    acepta_privacidad = serializers.BooleanField(help_text="DC-44: acepta el aviso de privacidad (una vez).")
    acepta_avisos_correo = serializers.BooleanField(
        required=False,
        default=False,
        help_text="DC-62: recibir por correo los avisos de sus viajes cuando no use Web Push.",
    )
    sitio_web = serializers.CharField(
        required=False, allow_blank=True, help_text="Campo trampa: debe ir vacío"
    )

    def validate_acepta_privacidad(self, valor):
        if not valor:
            raise serializers.ValidationError("Para crear la cuenta debes aceptar el aviso de privacidad.")
        return valor

    def validate_nombre(self, valor):
        valor = valor.strip()
        if not valor:
            raise serializers.ValidationError("Ingresa tu nombre.")
        return valor

    def validate_telefono(self, valor):
        telefono = normalizar_telefono(valor)
        validar_telefono_e164(telefono)
        return telefono


def _texto_obligatorio(datos: dict, campo: str, mensaje: str, errores: dict, largo: int = 80) -> None:
    datos[campo] = (datos.get(campo) or "").strip()[:largo]
    if not datos[campo]:
        errores[campo] = mensaje


class PersonaConvenioSerializer(serializers.Serializer):
    """CC-23 (DC-76): acompañante o pasajero de una reserva con pase. Sin padrón de empleados."""

    nombre = serializers.CharField(max_length=80)
    cargo = serializers.CharField(max_length=80)
    telefono = serializers.CharField(
        max_length=24, required=False, allow_blank=True, help_text="Obligatorio en vehículos separados."
    )
    correo = serializers.EmailField(max_length=254, required=False, allow_blank=True)

    def validate_nombre(self, valor):
        valor = valor.strip()
        if not valor:
            raise serializers.ValidationError("Ingresa el nombre.")
        return valor

    def validate_cargo(self, valor):
        valor = valor.strip()
        if not valor:
            raise serializers.ValidationError("Ingresa el cargo.")
        return valor

    def validate_telefono(self, valor):
        telefono = normalizar_telefono(valor or "")
        if telefono:
            validar_telefono_e164(telefono)
        return telefono

    def validate_correo(self, valor):
        return (valor or "").strip().lower()


class PersonaPasajeroSerializer(PersonaConvenioSerializer):
    """CC-26 (HU-76): acompañante u otra persona por quien pide el pasajero con cuenta. Sin cargo."""

    cargo = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")

    def validate_cargo(self, valor):
        return (valor or "").strip()


class ReservaConPaseMixin(serializers.Serializer):
    """CC-23 (HU-72): con `pase` la reserva es del convenio y queda a nombre de quien la pide (D7). CC-26: el
    pasajero con cuenta usa los mismos campos sin cargo (`pide_cargo = False`)."""

    pide_cargo = True

    pase = serializers.CharField(
        max_length=300, required=False, allow_blank=True, help_text="Pase de `convenio/pase/` (CC-23)."
    )
    para = serializers.ChoiceField(
        choices=[("MI", "Para mí"), ("OTRO", "Para otra persona")], required=False, default="MI"
    )
    pasajero_nombre = serializers.CharField(max_length=80, required=False, allow_blank=True)
    pasajero_cargo = serializers.CharField(max_length=80, required=False, allow_blank=True)
    pasajero_telefono = serializers.CharField(max_length=24, required=False, allow_blank=True)
    pasajero_correo = serializers.EmailField(max_length=254, required=False, allow_blank=True)
    acompanantes = PersonaConvenioSerializer(many=True, required=False, default=list)
    vehiculos = serializers.ChoiceField(
        choices=[("MISMO", "Mismo vehículo"), ("SEPARADOS", "Vehículos separados")],
        required=False,
        default="MISMO",
    )
    declara_informados = serializers.BooleanField(
        required=False,
        default=False,
        help_text="Quien pide declara que informó del aviso de privacidad a las personas que viajan.",
    )

    def validar_pase(self, datos: dict) -> dict:
        errores: dict = {}
        if datos.get("es_empresa"):
            errores["es_empresa"] = "Con el pase de convenio no se informan RUT ni razón social."
        if datos["para"] == "OTRO":
            _texto_obligatorio(datos, "pasajero_nombre", "Ingresa el nombre del pasajero.", errores)
            if self.pide_cargo:
                _texto_obligatorio(datos, "pasajero_cargo", "Ingresa el cargo del pasajero.", errores)
            else:
                datos["pasajero_cargo"] = (datos.get("pasajero_cargo") or "").strip()[:80]
            telefono = normalizar_telefono(datos.get("pasajero_telefono") or "")
            try:
                validar_telefono_e164(telefono)
            except Exception:
                errores["pasajero_telefono"] = "Ingresa el teléfono del pasajero (+56912345678)."
            datos["pasajero_telefono"] = telefono
            datos["pasajero_correo"] = (datos.get("pasajero_correo") or "").strip().lower()
        else:
            for campo in ("pasajero_nombre", "pasajero_cargo", "pasajero_telefono", "pasajero_correo"):
                datos[campo] = ""
        if datos["vehiculos"] == "SEPARADOS":
            faltan = [i for i, a in enumerate(datos["acompanantes"]) if not a.get("telefono")]
            if faltan:
                # D4: en vehículos separados cada persona es el Pasajero de su viaje.
                falta = {"telefono": ["En vehículos separados el teléfono es obligatorio."]}
                errores["acompanantes"] = [
                    falta if i in faltan else {} for i in range(len(datos["acompanantes"]))
                ]
        terceros = datos["para"] == "OTRO" or bool(datos["acompanantes"])
        if terceros and not datos.get("declara_informados"):
            errores["declara_informados"] = "Declara que informaste a las personas que viajan."
        if errores:
            raise serializers.ValidationError(errores)
        datos["pasajeros"] = 1 + len(datos["acompanantes"]) if datos["vehiculos"] == "MISMO" else 1
        return datos


class SolicitudConvenioSerializer(ReservaConPaseMixin, SolicitudSerializer):
    """HU-34 y HU-47: la cuenta del convenio pide a nombre de quien pide (`nombre`, `telefono`). CC-25: como
    en CC-23, para sí o para otra persona, con acompañantes y en el mismo vehículo o en vehículos separados.
    HU-46 (DC-80): sin WhatsApp (CC-19); por los terceros declara que les informó del aviso de privacidad, y
    la declaración queda ligada al usuario que reserva (DC-35). La cuenta aceptó el aviso al registrarse."""

    pase = None
    acepta_whatsapp = None
    acepta_privacidad = serializers.BooleanField(required=False)

    def validate_acepta_privacidad(self, valor):
        return valor

    def validate(self, datos):
        return self.validar_pase(super().validate(datos))


class SolicitudConvenioRespuestaSerializer(SolicitudRespuestaSerializer):
    viajes = serializers.IntegerField(
        help_text="CC-25: viajes creados (uno por persona en vehículos separados)."
    )


class ReservaPublicaSerializer(ReservaConPaseMixin, SolicitudSerializer):
    """HU-51 (CC-22): reserva sin cuenta, confirmada por correo. Sin WhatsApp (DC-55). Con `pase`, reserva de
    convenio del portal base (CC-23, ver `ReservaConPaseMixin`)."""

    acepta_whatsapp = None
    correo = serializers.EmailField(
        max_length=254, required=False, help_text="Obligatorio sin `pase`; con pase manda el correo del pase."
    )
    es_empresa = serializers.BooleanField(required=False, default=False)
    empresa_razon_social = serializers.CharField(max_length=120, required=False, allow_blank=True)
    empresa_rut = serializers.CharField(max_length=12, required=False, allow_blank=True)
    empresa_contacto = serializers.CharField(max_length=80, required=False, allow_blank=True)

    def validate(self, datos):
        datos = super().validate(datos)
        if datos.get("pase"):
            return self.validar_pase(datos)
        if not datos.get("correo"):
            raise serializers.ValidationError({"correo": "Ingresa tu correo."})
        if datos.get("es_empresa"):
            errores = {}
            for campo, texto in (
                ("empresa_razon_social", "Ingresa la razón social."),
                ("empresa_contacto", "Ingresa la persona de contacto."),
            ):
                datos[campo] = (datos.get(campo) or "").strip()
                if not datos[campo]:
                    errores[campo] = texto
            rut = normalizar_rut(datos.get("empresa_rut") or "")
            try:
                validar_rut(rut)
            except Exception:
                errores["empresa_rut"] = "Ingresa un RUT válido (12345678-9)."
            datos["empresa_rut"] = rut
            if errores:
                raise serializers.ValidationError(errores)
        return datos


class ReservaPublicaRespuestaSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    estado = serializers.CharField()
    recogida_en = serializers.DateTimeField()
    confirmar_hasta = serializers.DateTimeField()
    confirma_convenio = serializers.BooleanField(
        default=False, help_text="HU-54: la confirma el contacto del convenio, no el pasajero"
    )
    viajes = serializers.IntegerField(
        default=1, help_text="CC-23: viajes creados (vehículos separados crea uno por persona)."
    )
    mensaje = serializers.CharField()
    precio = PrecioPasajeroSerializer(allow_null=True, required=False, default=None, help_text="DC-103")


class PaseConvenioSerializer(serializers.Serializer):
    correo = serializers.EmailField(max_length=254)
    clave = serializers.CharField(max_length=64, write_only=True, trim_whitespace=True)


class PaseConvenioRespuestaSerializer(serializers.Serializer):
    pase = serializers.CharField()
    cliente_nombre = serializers.CharField()
    correo = serializers.CharField(help_text="El correo del pase, enmascarado")
    vence_en = serializers.DateTimeField()


class TokenSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=200)


class AutorizacionSerializer(TokenSerializer):
    decision = serializers.ChoiceField(choices=["autorizar", "rechazar"])


class ReservaConfirmadaSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    estado = serializers.CharField()
    recogida_en = serializers.DateTimeField()
    origen_dir = serializers.CharField()
    destino_dir = serializers.CharField()


class EncuestaSerializer(TokenSerializer):
    puntaje = serializers.IntegerField(min_value=1, max_value=5)
