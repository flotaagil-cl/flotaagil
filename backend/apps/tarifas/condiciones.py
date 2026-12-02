"""CC-28 (HU-81): esquema de las condiciones de reglas y recargos, y de los parámetros de cada fórmula.

Una condición es `{"dato": …, "operador": …, "valor": …}`; una regla calza si se cumplen todas. Las zonas
se nombran por su nombre y las comunas por su código CUT (ver models). Lo usan los serializadores (errores por
campo al editar el borrador) y la validación antes de publicar (HU-82).
"""

from dataclasses import dataclass, field
from datetime import date, time

from .models import Formula

# dato → operadores permitidos
NUMERICOS = ("igual", "mayor", "mayor_igual", "menor", "menor_igual", "entre")
LUGAR = ("es", "no_es", "en", "no_en")
DATOS = {
    "origen_comuna": LUGAR,
    "destino_comuna": LUGAR,
    "origen_zona": LUGAR,
    "destino_zona": LUGAR,
    "distancia_km": NUMERICOS,
    "dia_semana": ("en", "no_en"),
    "horario": ("entre",),
    "feriado": ("es",),
    "fecha": ("entre",),
    "convenio": ("es", "no_es", "en", "no_en", "existe"),
    "canal": ("es", "no_es", "en", "no_en"),
    "categoria": ("es", "no_es", "en", "no_en"),
    "pasajeros": NUMERICOS,
    "maletas": NUMERICOS,
    "tipo_reserva": ("es",),
}
TIPOS_RESERVA = ("NORMAL", "POR_HORA")


@dataclass
class Contexto:
    """Lo que existe para la empresa y la versión: con qué se comparan los valores."""

    zonas: set[str] = field(default_factory=set)
    comunas: set[str] = field(default_factory=set)
    convenios: set[int] = field(default_factory=set)
    categorias: set[int] = field(default_factory=set)
    canales: set[str] = field(default_factory=set)


def _lista(valor) -> list:
    return valor if isinstance(valor, list) else [valor]


def _entero(valor, minimo=0) -> bool:
    return isinstance(valor, int) and not isinstance(valor, bool) and valor >= minimo


def _numero(valor) -> bool:
    """Km admite un decimal (18,2 km); se guarda como número, nunca como dinero."""
    return isinstance(valor, int | float) and not isinstance(valor, bool) and valor >= 0


def _hora(texto) -> bool:
    try:
        time.fromisoformat(texto)
    except (TypeError, ValueError):
        return False
    return len(texto) == 5


def _fecha(texto) -> bool:
    """AAAA-MM-DD (una fecha) o MM-DD (todos los años)."""
    if not isinstance(texto, str):
        return False
    try:
        date.fromisoformat(texto if len(texto) == 10 else f"2024-{texto}")
    except ValueError:
        return False
    return len(texto) in (5, 10)


def _error_valor(dato: str, operador: str, valor, ctx: Contexto) -> str | None:
    """Mensaje si el valor no sirve para ese dato; None si está bien."""
    valores = _lista(valor)
    if operador in ("en", "no_en") and (not isinstance(valor, list) or not valor):
        return "Elige al menos un valor."
    if operador in ("es", "no_es") and isinstance(valor, list):
        return "Elige un solo valor (o usa «está en»)."
    if dato in ("origen_comuna", "destino_comuna"):
        if valor in (None, ""):
            return "Elige una comuna."
        malos = [v for v in valores if v not in ctx.comunas]
        return f"Comuna desconocida: {', '.join(map(str, malos))}." if malos else None
    if dato in ("origen_zona", "destino_zona"):
        if valor in (None, ""):
            return "Elige una zona."
        malos = [v for v in valores if v not in ctx.zonas]
        return f"Zona desconocida: {', '.join(map(str, malos))}." if malos else None
    if dato in ("distancia_km", "pasajeros", "maletas"):
        revisa = _numero if dato == "distancia_km" else _entero
        if operador == "entre":
            if not (isinstance(valor, list) and len(valor) == 2 and all(revisa(v) for v in valor)):
                return "Indica dos valores: desde y hasta."
            return None if valor[0] <= valor[1] else "«Desde» no puede ser mayor que «hasta»."
        return None if revisa(valor) else "Indica un número mayor o igual a cero."
    if dato == "dia_semana":
        return (
            None
            if all(_entero(v) and v <= 6 for v in valores)
            else "Los días van de 0 (lunes) a 6 (domingo)."
        )
    if dato == "horario":
        ok = (
            isinstance(valor, list)
            and len(valor) == 2
            and all(_hora(v) for v in valor)
            and valor[0] != valor[1]
        )
        return (
            None if ok else "Indica dos horas distintas (HH:MM); si la segunda es menor, cruza la medianoche."
        )
    if dato == "feriado":
        return None if isinstance(valor, bool) else "Indica sí o no."
    if dato == "fecha":
        if not (isinstance(valor, list) and len(valor) == 2 and all(_fecha(v) for v in valor)):
            return "Indica dos fechas (AAAA-MM-DD, o MM-DD para todos los años)."
        return None if len(valor[0]) == len(valor[1]) else "Usa el mismo formato en las dos fechas."
    if dato == "convenio":
        if operador == "existe":
            return None if isinstance(valor, bool) else "Indica sí o no."
        if valor in (None, ""):
            return "Elige un convenio."
        malos = [v for v in valores if v not in ctx.convenios]
        return "Convenio desconocido." if malos else None
    if dato == "canal":
        if valor in (None, ""):
            return "Elige un canal."
        malos = [v for v in valores if v not in ctx.canales]
        return f"Canal desconocido: {', '.join(map(str, malos))}." if malos else None
    if dato == "categoria":
        if valor in (None, ""):
            return "Elige una categoría de vehículo."
        malos = [v for v in valores if v not in ctx.categorias]
        return "Categoría de vehículo desconocida." if malos else None
    if dato == "tipo_reserva":
        if valor in (None, ""):
            return "Elige un tipo de reserva."
        return None if valor in TIPOS_RESERVA else "Tipo de reserva desconocido."
    return None  # pragma: no cover - DATOS ya filtró el dato


def errores_condiciones(condiciones, ctx: Contexto) -> list[str]:
    """Una lista de mensajes, cada uno con el número de la condición («Condición 2: …»)."""
    if not isinstance(condiciones, list):
        return ["Las condiciones deben ser una lista."]
    errores = []
    for n, c in enumerate(condiciones, start=1):
        if not isinstance(c, dict) or set(c) != {"dato", "operador", "valor"}:
            errores.append(f"Condición {n}: debe tener dato, operador y valor.")
            continue
        dato, operador = c["dato"], c["operador"]
        if dato not in DATOS:
            errores.append(f"Condición {n}: dato desconocido «{dato}».")
            continue
        if operador not in DATOS[dato]:
            errores.append(f"Condición {n}: «{operador}» no sirve para «{dato}».")
            continue
        mensaje = _error_valor(dato, operador, c["valor"], ctx)
        if mensaje:
            errores.append(f"Condición {n}: {mensaje}")
    return errores


ETIQUETAS_PARAMETROS = {
    "precio": "precio",
    "banderazo": "banderazo",
    "por_km": "por km",
    "por_minuto": "por minuto",
    "por_hora": "por hora",
    "minimo_horas": "mínimo de horas",
    "fraccion_min": "fracción en minutos",
    "porcentaje": "porcentaje",
}


def _monto(p: dict, clave: str, obligatorio=True) -> str | None:
    etiqueta = ETIQUETAS_PARAMETROS.get(clave, clave)
    if clave not in p:
        return f"Falta «{etiqueta}»." if obligatorio else None
    return None if _entero(p[clave]) else f"«{etiqueta}» debe ser un monto entero mayor o igual a cero."


def _lugar(lugar, ctx: Contexto) -> bool:
    if not isinstance(lugar, dict) or len(lugar) != 1:
        return False
    ((tipo, valor),) = lugar.items()
    return (tipo == "comuna" and valor in ctx.comunas) or (tipo == "zona" and valor in ctx.zonas)


def errores_formula(formula: str, p, ctx: Contexto) -> list[str]:
    """Errores de los parámetros de la fórmula. Montos en pesos enteros, porcentajes enteros."""
    if not isinstance(p, dict):
        return ["Los parámetros deben ser un objeto."]
    claves = {
        Formula.FIJO: ["precio"],
        Formula.KM: ["banderazo", "por_km"],
        Formula.TIEMPO: ["banderazo", "por_minuto"],
        Formula.KM_TIEMPO: ["banderazo", "por_km", "por_minuto"],
        Formula.POR_HORA: ["por_hora"],
    }
    if formula in claves:
        errores = [e for c in claves[formula] if (e := _monto(p, c))]
        if formula == Formula.POR_HORA:
            for clave, minimo in (("minimo_horas", 1), ("fraccion_min", 1)):
                if clave in p and not (_entero(p[clave], minimo)):
                    etiqueta = ETIQUETAS_PARAMETROS.get(clave, clave)
                    errores.append(f"«{etiqueta}» debe ser un entero mayor o igual a {minimo}.")
            if "fraccion_min" in p and _entero(p["fraccion_min"], 1) and 60 % p["fraccion_min"]:
                errores.append("La fracción debe dividir la hora (15, 20, 30 o 60 minutos).")
        return errores
    if formula == Formula.HEREDADA:
        v = p.get("porcentaje")
        ok = isinstance(v, int) and not isinstance(v, bool) and -100 < v <= 1000 and v != 0
        return [] if ok else ["«porcentaje» debe ser un entero distinto de 0, mayor que -100 y hasta 1000."]
    if formula == Formula.TRAMOS:
        errores = [e for e in [_monto(p, "banderazo", obligatorio=False)] if e]
        tramos = p.get("tramos")
        if not isinstance(tramos, list) or not tramos:
            return [*errores, "Agrega al menos un tramo."]
        esperado = 0
        for n, t in enumerate(tramos, start=1):
            if not isinstance(t, dict) or not _entero(t.get("desde_km")) or not _entero(t.get("por_km")):
                errores.append(f"Tramo {n}: indica desde qué km (entero) y el valor por km.")
                continue
            hasta = t.get("hasta_km")
            ultimo = n == len(tramos)
            if t["desde_km"] != esperado:
                errores.append(f"Tramo {n}: debe empezar en el km {esperado}, sin huecos ni superposiciones.")
            if hasta is None and not ultimo:
                errores.append(f"Tramo {n}: solo el último tramo puede no tener límite.")
            elif hasta is not None and (not _entero(hasta) or hasta <= t["desde_km"]):
                errores.append(f"Tramo {n}: «hasta» debe ser mayor que «desde».")
            esperado = hasta if _entero(hasta) else esperado
        return errores
    if formula == Formula.TABLA:
        errores = []
        if p.get("sin_ruta", "GENERAL") not in ("GENERAL", "RECHAZAR"):
            errores.append("«sin_ruta» debe ser GENERAL o RECHAZAR.")
        filas = p.get("filas")
        if not isinstance(filas, list) or not filas:
            return [*errores, "Agrega al menos una ruta a la tabla."]
        for n, f in enumerate(filas, start=1):
            if (
                not isinstance(f, dict)
                or not _lugar(f.get("origen"), ctx)
                or not _lugar(f.get("destino"), ctx)
            ):
                errores.append(f"Ruta {n}: origen y destino deben ser una comuna o una zona conocida.")
            elif not _entero(f.get("precio")):
                errores.append(f"Ruta {n}: el precio debe ser un monto entero mayor o igual a cero.")
        return errores
    return [f"Fórmula desconocida «{formula}»."]
