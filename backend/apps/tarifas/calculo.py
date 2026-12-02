"""CC-28 (HU-82, DC-87): motor de cálculo de la tarifa. Puro: no consulta la base, solo usa enteros.

`cotizar(datos, tarifa)` recibe los datos del viaje (con la comuna y las zonas ya resueltas) y la tarifa
cargada, y devuelve la cotización con sus líneas. Mismos datos, mismo resultado.

Orden del precio base (DC-87):
1. la primera regla activa y vigente que pasa por encima de los precios fijos y calza;
2. el precio fijo de la ruta (primero el de la categoría pedida, después el de «Todos»; el de comunas antes
   que el de zonas; también el sentido inverso si vale en ambos);
3. la primera regla activa y vigente que calza, en orden;
4. la regla general.

Composición del total: base según la fórmula (HEREDADA aplica su porcentaje sobre la base que habría resultado
sin ella) → mínimo y máximo → descuento → recargos (los porcentuales sobre la base ya ajustada; cada uno con
su tope) → redondeo hacia arriba → peajes, que no se redondean y solo suman al total si los paga el pasajero.

Recargos automáticos: todos los activos cuyas condiciones calzan; si el precio fijo o la regla elegida tiene
recargos asociados, solo esos. Los recargos manuales (despacho, pasajero o conductor) llegan en los datos.
"""

from dataclasses import dataclass, field
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

SANTIAGO = ZoneInfo("America/Santiago")


class SinDatos(Exception):
    """Faltan datos para calcular (km, minutos u horas): el precio queda «por calcular»."""


# --- Tarifa cargada --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Lugar:
    comuna: str | None = None
    zona: str | None = None


@dataclass(frozen=True)
class PrecioFijo:
    id: int
    origen: Lugar
    destino: Lugar
    precio: int
    ambos_sentidos: bool = True
    categoria_id: int | None = None
    recargos: tuple[int, ...] = ()
    nombre: str = ""


@dataclass(frozen=True)
class Regla:
    id: int
    nombre: str
    formula: str
    parametros: dict
    orden: int = 0
    nombre_publico: str = ""
    activa: bool = True
    pasa_sobre_precios_fijos: bool = False
    es_general: bool = False
    vigente_desde: date | None = None
    vigente_hasta: date | None = None
    condiciones: tuple = ()
    minimo: int | None = None
    maximo: int | None = None
    redondeo: int | None = None
    descuento_tipo: str | None = None
    descuento_valor: int | None = None
    recargos: tuple[int, ...] = ()


@dataclass(frozen=True)
class Recargo:
    id: int
    nombre: str
    tipo: str
    valor: int
    aplica: str
    unidad: str | None = None
    cantidad_incluida: int = 0
    condiciones: tuple = ()
    tope: int | None = None
    visible_pasajero: bool = True
    activo: bool = True
    orden: int = 0


@dataclass(frozen=True)
class Peajes:
    modo: str = "INCLUIDOS"
    paga: str = "PASAJERO"
    monto_fijo: int | None = None
    condiciones: tuple = ()
    porticos: dict = field(default_factory=dict)  # id → (nombre, normal, punta, saturación)
    tramos: tuple = ()  # (zona_a, zona_b, (ids de pórticos))
    franjas: tuple = ()  # (días, desde, hasta, tipo)


@dataclass(frozen=True)
class Tarifa:
    version_id: int
    numero: int
    reglas: tuple[Regla, ...]
    precios: tuple[PrecioFijo, ...] = ()
    recargos: dict = field(default_factory=dict)  # id → Recargo
    peajes: Peajes = field(default_factory=Peajes)
    redondeo: int = 0
    usar_precios_fijos: bool = True


# --- Datos del viaje y resultado ---------------------------------------------------------------------


@dataclass(frozen=True)
class RecargoManual:
    recargo_id: int
    cantidad: int | None = None
    monto: int | None = None


@dataclass(frozen=True)
class DatosViaje:
    momento: datetime
    origen_comuna: str | None = None
    destino_comuna: str | None = None
    origen_zonas: frozenset = frozenset()
    destino_zonas: frozenset = frozenset()
    metros: int | None = None
    minutos: int | None = None
    convenio_id: int | None = None
    canal: str | None = None
    categoria_id: int | None = None
    pasajeros: int = 1
    maletas: int = 0
    tipo_reserva: str = "NORMAL"
    minutos_contratados: int | None = None
    espera_min: int | None = None
    feriado: bool = False
    manuales: tuple[RecargoManual, ...] = ()
    peajes_reales: int | None = None


@dataclass(frozen=True)
class Linea:
    tipo: str  # BASE | RECARGO | DESCUENTO | REDONDEO | PEAJE
    concepto: str
    monto: int
    cantidad: int = 1
    aplicado_por: str = "SISTEMA"
    visible_pasajero: bool = True


@dataclass(frozen=True)
class Cotizacion:
    origen: str | None  # PRECIO_FIJO | REGLA | GENERAL; None si queda por calcular
    referencia_id: int | None
    nombre: str
    nombre_publico: str
    lineas: tuple[Linea, ...]
    base: int
    recargos: int
    descuento: int
    redondeo: int
    subtotal: int
    peajes: int
    total: int
    metros: int | None = None
    minutos: int | None = None
    por_calcular: str | None = None  # motivo, si faltan datos

    @property
    def peajes_al_pasajero(self) -> int:
        return self.total - self.subtotal


def _por_calcular(motivo: str, datos: DatosViaje) -> Cotizacion:
    return Cotizacion(None, None, "", "", (), 0, 0, 0, 0, 0, 0, 0, datos.metros, datos.minutos, motivo)


# --- Aritmética entera ----------------------------------------------------------------------------------


def porcentaje(monto: int, por: int) -> int:
    """`monto` por `por` / 100, redondeado al peso más cercano (las mitades hacia arriba)."""
    producto = monto * por
    return (producto + 50) // 100 if producto >= 0 else -((-producto + 50) // 100)


def por_km(valor: int, metros: int) -> int:
    return (valor * metros + 500) // 1000


def redondear(monto: int, paso: int) -> int:
    """Hacia arriba al múltiplo de `paso` (0 = sin redondeo). Redondear dos veces da lo mismo."""
    if paso <= 0 or monto <= 0:
        return max(monto, 0)
    return -(-monto // paso) * paso


# --- Condiciones -----------------------------------------------------------------------------------------


def _local(momento: datetime) -> datetime:
    return momento.astimezone(SANTIAGO)


def _comparar(actual, operador: str, valor) -> bool:
    if operador == "igual":
        return actual == valor
    if operador == "mayor":
        return actual > valor
    if operador == "mayor_igual":
        return actual >= valor
    if operador == "menor":
        return actual < valor
    if operador == "menor_igual":
        return actual <= valor
    return valor[0] <= actual <= valor[1]  # entre


def _pertenece(actual, operador: str, valor) -> bool:
    """es / no_es / en / no_en con un valor o un conjunto (zonas)."""
    conjunto = actual if isinstance(actual, frozenset | set) else {actual}
    if operador == "es":
        return valor in conjunto
    if operador == "no_es":
        return valor not in conjunto
    if operador == "en":
        return bool(conjunto & set(valor))
    return not (conjunto & set(valor))  # no_en


def _en_horario(hora: time, desde: time, hasta: time) -> bool:
    return desde <= hora < hasta if desde < hasta else hora >= desde or hora < hasta


def _en_fechas(dia: date, valor) -> bool:
    a, b = valor
    if len(a) == 10:
        return date.fromisoformat(a) <= dia <= date.fromisoformat(b)
    actual = (dia.month, dia.day)
    desde, hasta = (tuple(int(x) for x in v.split("-")) for v in (a, b))
    return desde <= actual <= hasta if desde <= hasta else actual >= desde or actual <= hasta


def calza(condicion: dict, d: DatosViaje) -> bool:
    dato, operador, valor = condicion["dato"], condicion["operador"], condicion["valor"]
    local = _local(d.momento)
    if dato == "origen_comuna":
        return _pertenece(d.origen_comuna, operador, valor)
    if dato == "destino_comuna":
        return _pertenece(d.destino_comuna, operador, valor)
    if dato == "origen_zona":
        return _pertenece(d.origen_zonas, operador, valor)
    if dato == "destino_zona":
        return _pertenece(d.destino_zonas, operador, valor)
    if dato == "distancia_km":
        if d.metros is None:
            raise SinDatos("Faltan los km del viaje.")
        return _comparar(d.metros / 1000, operador, valor)
    if dato == "pasajeros":
        return _comparar(d.pasajeros, operador, valor)
    if dato == "maletas":
        return _comparar(d.maletas, operador, valor)
    if dato == "dia_semana":
        return _pertenece(local.weekday(), operador, valor)
    if dato == "horario":
        return _en_horario(local.time(), time.fromisoformat(valor[0]), time.fromisoformat(valor[1]))
    if dato == "feriado":
        return d.feriado is valor
    if dato == "fecha":
        return _en_fechas(local.date(), valor)
    if dato == "convenio":
        if operador == "existe":
            return (d.convenio_id is not None) is valor
        return _pertenece(d.convenio_id, operador, valor)
    if dato == "canal":
        return _pertenece(d.canal, operador, valor)
    if dato == "categoria":
        return _pertenece(d.categoria_id, operador, valor)
    if dato == "tipo_reserva":
        return d.tipo_reserva == valor
    return False


def calzan(condiciones, d: DatosViaje) -> bool:
    return all(calza(c, d) for c in condiciones)


def _vigente(regla: Regla, d: DatosViaje) -> bool:
    dia = _local(d.momento).date()
    return (regla.vigente_desde is None or regla.vigente_desde <= dia) and (
        regla.vigente_hasta is None or dia <= regla.vigente_hasta
    )


# --- Elegir de dónde sale el precio ----------------------------------------------------------------------


def _coincide(lugar: Lugar, comuna: str | None, zonas: frozenset) -> int:
    """0 si no coincide; 2 si coincide por comuna y 1 por zona (más específico gana)."""
    if lugar.comuna is not None:
        return 2 if lugar.comuna == comuna else 0
    return 1 if lugar.zona in zonas else 0


def precio_fijo(t: Tarifa, d: DatosViaje) -> PrecioFijo | None:
    mejor, puntaje = None, (-1, -1)
    for p in t.precios:
        if p.categoria_id is not None and p.categoria_id != d.categoria_id:
            continue
        directo = _coincide(p.origen, d.origen_comuna, d.origen_zonas) and _coincide(
            p.destino, d.destino_comuna, d.destino_zonas
        )
        inverso = p.ambos_sentidos and (
            _coincide(p.origen, d.destino_comuna, d.destino_zonas)
            and _coincide(p.destino, d.origen_comuna, d.origen_zonas)
        )
        if not (directo or inverso):
            continue
        if directo:
            especifico = _coincide(p.origen, d.origen_comuna, d.origen_zonas) + _coincide(
                p.destino, d.destino_comuna, d.destino_zonas
            )
        else:
            especifico = _coincide(p.origen, d.destino_comuna, d.destino_zonas) + _coincide(
                p.destino, d.origen_comuna, d.origen_zonas
            )
        candidato = (p.categoria_id is not None, especifico + (1 if directo else 0))
        if candidato > puntaje:
            mejor, puntaje = p, candidato
    return mejor


def elegir(t: Tarifa, d: DatosViaje, excluir: frozenset = frozenset()) -> PrecioFijo | Regla:
    reglas = [r for r in t.reglas if r.activa and not r.es_general and r.id not in excluir and _vigente(r, d)]
    for regla in reglas:
        if regla.pasa_sobre_precios_fijos and calzan(regla.condiciones, d):
            return regla
    if t.usar_precios_fijos:
        precio = precio_fijo(t, d)
        if precio is not None:
            return precio
    for regla in reglas:
        if not regla.pasa_sobre_precios_fijos and calzan(regla.condiciones, d):
            return regla
    return next(r for r in t.reglas if r.es_general)


# --- Fórmulas ----------------------------------------------------------------------------------------------


def _metros(d: DatosViaje) -> int:
    if d.metros is None:
        raise SinDatos("Faltan los km del viaje.")
    return d.metros


def _minutos(d: DatosViaje) -> int:
    if d.minutos is None:
        raise SinDatos("Faltan los minutos del viaje.")
    return d.minutos


def _tabla(regla: Regla, t: Tarifa, d: DatosViaje) -> int:
    for fila in regla.parametros["filas"]:
        o, de = Lugar(**fila["origen"]), Lugar(**fila["destino"])
        if (
            _coincide(o, d.origen_comuna, d.origen_zonas) and _coincide(de, d.destino_comuna, d.destino_zonas)
        ) or (
            _coincide(o, d.destino_comuna, d.destino_zonas) and _coincide(de, d.origen_comuna, d.origen_zonas)
        ):
            return fila["precio"]
    if regla.parametros.get("sin_ruta", "GENERAL") == "RECHAZAR":
        raise SinDatos(f"La ruta no está en la tabla de «{regla.nombre}»: fija el precio a mano.")
    return _base_ajustada(next(r for r in t.reglas if r.es_general), t, d)[0]


def _tramos(p: dict, metros: int) -> int:
    total = p.get("banderazo", 0)
    for tramo in p["tramos"]:
        desde = tramo["desde_km"] * 1000
        hasta = metros if tramo.get("hasta_km") is None else min(metros, tramo["hasta_km"] * 1000)
        if hasta > desde:
            total += por_km(tramo["por_km"], hasta - desde)
    return total


def _por_hora(p: dict, d: DatosViaje) -> int:
    if d.minutos_contratados is None:
        raise SinDatos("Faltan las horas del servicio.")
    fraccion = p.get("fraccion_min", 60)
    minutos = max(d.minutos_contratados, p.get("minimo_horas", 1) * 60)
    bloques = -(-minutos // fraccion)
    return (p["por_hora"] * bloques * fraccion + 30) // 60


def base_de(fuente: PrecioFijo | Regla, t: Tarifa, d: DatosViaje) -> int:
    if isinstance(fuente, PrecioFijo):
        return fuente.precio
    p, formula = fuente.parametros, fuente.formula
    if formula == "FIJO":
        return p["precio"]
    if formula == "TABLA":
        return _tabla(fuente, t, d)
    if formula == "KM":
        return p["banderazo"] + por_km(p["por_km"], _metros(d))
    if formula == "TIEMPO":
        return p["banderazo"] + p["por_minuto"] * _minutos(d)
    if formula == "KM_TIEMPO":
        return p["banderazo"] + por_km(p["por_km"], _metros(d)) + p["por_minuto"] * _minutos(d)
    if formula == "TRAMOS":
        return _tramos(p, _metros(d))
    if formula == "POR_HORA":
        return _por_hora(p, d)
    # HEREDADA: lo que correspondería sin esta regla, con su porcentaje.
    heredada = elegir(t, d, excluir=frozenset({fuente.id}))
    return porcentaje(_base_ajustada(heredada, t, d)[0], 100 + p["porcentaje"])


def _base_ajustada(fuente, t: Tarifa, d: DatosViaje) -> tuple[int, int]:
    """(base después de mínimo, máximo y descuento; descuento aplicado)."""
    base = base_de(fuente, t, d)
    if isinstance(fuente, Regla):
        if fuente.minimo is not None:
            base = max(base, fuente.minimo)
        if fuente.maximo is not None:
            base = min(base, fuente.maximo)
        if fuente.descuento_tipo:
            descuento = (
                porcentaje(base, fuente.descuento_valor)
                if fuente.descuento_tipo == "PORCENTAJE"
                else fuente.descuento_valor
            )
            descuento = min(descuento, base)
            return base - descuento, descuento
    return max(base, 0), 0


# --- Recargos y peajes --------------------------------------------------------------------------------------


def _recargos_asociados(fuente, t: Tarifa, d: DatosViaje) -> tuple[int, ...]:
    if fuente.recargos:
        return fuente.recargos
    if isinstance(fuente, Regla) and fuente.formula == "HEREDADA":
        return _recargos_asociados(elegir(t, d, excluir=frozenset({fuente.id})), t, d)
    return ()


def _monto_recargo(r: Recargo, base: int, d: DatosViaje, manual: RecargoManual | None) -> tuple[int, int]:
    """(cantidad, monto) antes del tope."""
    if r.tipo == "FIJO":
        return 1, r.valor
    if r.tipo == "PORCENTAJE":
        return 1, porcentaje(base, r.valor)
    if r.tipo == "POR_UNIDAD":
        if manual is not None and manual.cantidad is not None:
            unidades = manual.cantidad
        else:
            unidades = max((d.maletas if r.unidad == "MALETAS" else d.pasajeros) - r.cantidad_incluida, 0)
        return unidades, unidades * r.valor
    if r.tipo == "POR_MINUTO":
        espera = manual.cantidad if manual is not None and manual.cantidad is not None else d.espera_min
        minutos = max((espera or 0) - r.cantidad_incluida, 0)
        return minutos, minutos * r.valor
    if r.tipo == "POR_KM":
        return 1, por_km(r.valor, _metros(d))
    return 1, (manual.monto if manual is not None and manual.monto is not None else 0)  # COSTO_REAL


def _recargos(fuente, base: int, t: Tarifa, d: DatosViaje) -> list[Linea]:
    asociados = _recargos_asociados(fuente, t, d)
    elegidos: list[tuple[Recargo, RecargoManual | None]] = []
    for r in t.recargos.values():
        if (
            r.activo
            and r.aplica == "AUTOMATICO"
            and (not asociados or r.id in asociados)
            and calzan(r.condiciones, d)
        ):
            elegidos.append((r, None))
    for manual in d.manuales:
        r = t.recargos.get(manual.recargo_id)
        if r is not None and r.activo and r.aplica != "AUTOMATICO":
            elegidos.append((r, manual))
    lineas = []
    for r, manual in sorted(elegidos, key=lambda par: (par[0].orden, par[0].id)):
        cantidad, monto = _monto_recargo(r, base, d, manual)
        if r.tope is not None:
            monto = min(monto, r.tope)
        if monto > 0:
            aplicado = "SISTEMA" if manual is None else r.aplica
            lineas.append(Linea("RECARGO", r.nombre, monto, cantidad, aplicado, r.visible_pasajero))
    return lineas


def _franja(peajes: Peajes, momento: datetime) -> str:
    local = _local(momento)
    tipo = "NORMAL"
    for dias, desde, hasta, franja in peajes.franjas:
        if local.weekday() in dias and desde <= local.time() < hasta:
            tipo = "SATURACION" if franja == "SATURACION" or tipo == "SATURACION" else franja
    return tipo


def peajes_de(t: Tarifa, d: DatosViaje) -> tuple[int, str]:
    """(monto, quién lo aplica)."""
    peajes = t.peajes
    if peajes.modo == "COSTO_REAL":
        return d.peajes_reales or 0, "CONDUCTOR"
    if peajes.modo == "FIJO":
        return (peajes.monto_fijo or 0) if calzan(peajes.condiciones, d) else 0, "SISTEMA"
    if peajes.modo != "ESTIMADOS":
        return 0, "SISTEMA"
    columna = {"NORMAL": 1, "PUNTA": 2, "SATURACION": 3}[_franja(peajes, d.momento)]
    for zona_a, zona_b, porticos in peajes.tramos:
        if (zona_a in d.origen_zonas and zona_b in d.destino_zonas) or (
            zona_b in d.origen_zonas and zona_a in d.destino_zonas
        ):
            return sum(peajes.porticos[p][columna] for p in porticos if p in peajes.porticos), "SISTEMA"
    return 0, "SISTEMA"


# --- Cotizar ----------------------------------------------------------------------------------------------


def _origen(fuente) -> str:
    if isinstance(fuente, PrecioFijo):
        return "PRECIO_FIJO"
    return "GENERAL" if fuente.es_general else "REGLA"


def cotizar(datos: DatosViaje, tarifa: Tarifa) -> Cotizacion:
    try:
        fuente = elegir(tarifa, datos)
        base, descuento = _base_ajustada(fuente, tarifa, datos)
        recargos = _recargos(fuente, base, tarifa, datos)
        peajes, peaje_por = peajes_de(tarifa, datos)
    except SinDatos as error:
        return _por_calcular(str(error), datos)
    nombre = fuente.nombre if isinstance(fuente, Regla) else fuente.nombre or "Precio por ruta"
    publico = (fuente.nombre_publico or fuente.nombre) if isinstance(fuente, Regla) else nombre
    lineas = [Linea("BASE", nombre, base + descuento)]
    if descuento:
        lineas.append(Linea("DESCUENTO", f"Descuento de «{nombre}»", -descuento))
    lineas += recargos
    suma_recargos = sum(linea.monto for linea in recargos)
    paso = fuente.redondeo if isinstance(fuente, Regla) and fuente.redondeo is not None else tarifa.redondeo
    sin_redondeo = base + suma_recargos
    subtotal = redondear(sin_redondeo, paso)
    if subtotal != sin_redondeo:
        lineas.append(Linea("REDONDEO", "Redondeo", subtotal - sin_redondeo, visible_pasajero=False))
    if peajes:
        lineas.append(Linea("PEAJE", "Peajes", peajes, aplicado_por=peaje_por))
    total = subtotal + (peajes if tarifa.peajes.paga == "PASAJERO" else 0)
    return Cotizacion(
        origen=_origen(fuente),
        referencia_id=fuente.id,
        nombre=nombre,
        nombre_publico=publico,
        lineas=tuple(lineas),
        base=base + descuento,
        recargos=suma_recargos,
        descuento=descuento,
        redondeo=subtotal - sin_redondeo,
        subtotal=subtotal,
        peajes=peajes,
        total=total,
        metros=datos.metros,
        minutos=datos.minutos,
    )
