"""CC-28 (HU-82): revisión de una versión antes de publicarla, y sus diferencias con otra.

Errores (no se publica): regla general ausente o incompleta, condiciones o fórmulas inválidas (datos
desconocidos, tramos con huecos o superpuestos), zonas por comunas sin comunas y política de peajes
incompleta.

Avisos (se puede publicar):
- Regla tapada. Heurística sobre origen y destino: una regla que no pasa por encima de los precios fijos no
  se usa en las rutas que ya tienen precio fijo. Si sus condiciones de lugar (es / está en, de comuna o
  zona) quedan todas cubiertas por precios fijos, nunca se usa; si no tiene condiciones de lugar y hay
  precios fijos, se avisa que no se usará en esas rutas. También se tapa una regla si una anterior del mismo
  grupo no tiene condiciones (o tiene exactamente las mismas) y no tiene vigencia.
- Comunas con reservas en los últimos 30 días que no tienen precio fijo (caerán en las reglas).
- Pórticos sin valor y precios fijos duplicados (la misma ruta en los dos sentidos).
"""

import hashlib
from datetime import timedelta
from itertools import product

from django.db import connection
from django.utils import timezone

from . import versiones
from .condiciones import errores_condiciones, errores_formula
from .models import (
    AplicaRecargo,
    ModoPeajes,
    PoliticaPeajes,
    Portico,
    PrecioFijo,
    Recargo,
    Regla,
    TipoZona,
    TramoPeaje,
    VersionTarifa,
    Zona,
)

DIAS_RESERVAS = 30
LUGARES = ("origen_comuna", "origen_zona", "destino_comuna", "destino_zona")


def clave_aviso(donde: str, mensaje: str) -> str:
    """Huella del aviso (DC-106): cambia si cambia lo que lo produce (el texto trae nombres y montos)."""
    return hashlib.sha256(f"{donde}|{mensaje}".encode()).hexdigest()[:16]


def _item(donde: str, mensaje: str) -> dict:
    return {"donde": donde, "mensaje": mensaje, "clave": clave_aviso(donde, mensaje)}


def _lugar_texto(comuna, zona) -> str:
    return f"c:{comuna.codigo}" if comuna else f"z:{zona.nombre}"


def _rutas_con_precio(version) -> set[tuple[str, str]]:
    rutas = set()
    for p in PrecioFijo.objects.filter(version=version, categoria__isnull=True).select_related(*LUGARES):
        o, d = _lugar_texto(p.origen_comuna, p.origen_zona), _lugar_texto(p.destino_comuna, p.destino_zona)
        rutas.add((o, d))
        if p.ambos_sentidos:
            rutas.add((d, o))
    return rutas


def _lugares_de(regla: Regla, lado: str) -> set[str] | None:
    """Los lugares (c:CUT o z:Zona) que exige la regla para ese lado, o None si no restringe."""
    exigidos = None
    for c in regla.condiciones:
        if c["dato"] in (f"{lado}_comuna", f"{lado}_zona") and c["operador"] in ("es", "en"):
            prefijo = "c:" if c["dato"].endswith("comuna") else "z:"
            valores = {
                prefijo + str(v) for v in (c["valor"] if isinstance(c["valor"], list) else [c["valor"]])
            }
            exigidos = valores if exigidos is None else exigidos & valores
    return exigidos


def _avisos_tapadas(version, reglas: list[Regla]) -> list[dict]:
    avisos = []
    rutas = _rutas_con_precio(version) if version.usar_precios_fijos else set()
    for regla in reglas:
        if regla.es_general or not regla.activa or regla.pasa_sobre_precios_fijos or not rutas:
            continue
        origenes, destinos = _lugares_de(regla, "origen"), _lugares_de(regla, "destino")
        if origenes is not None and destinos is not None:
            if all(ruta in rutas for ruta in product(origenes, destinos)):
                avisos.append(
                    _item(
                        f"Regla «{regla.nombre}»",
                        "Nunca se usa: todas sus rutas tienen precio por ruta. "
                        "Márcala «Tiene prioridad sobre los precios por ruta» si debe aplicar.",
                    )
                )
        elif origenes is None and destinos is None:
            avisos.append(
                _item(
                    f"Regla «{regla.nombre}»",
                    f"No se usa en las {len(rutas)} rutas con precio por ruta. "
                    "Márcala «Tiene prioridad sobre los precios por ruta» si debe aplicar también ahí.",
                )
            )
    for grupo in (True, False):
        anteriores = []
        for regla in [
            r for r in reglas if not r.es_general and r.activa and r.pasa_sobre_precios_fijos is grupo
        ]:
            for previa in anteriores:
                sin_vigencia = previa.vigente_desde is None and previa.vigente_hasta is None
                if sin_vigencia and (not previa.condiciones or previa.condiciones == regla.condiciones):
                    avisos.append(
                        _item(
                            f"Regla «{regla.nombre}»",
                            f"Nunca se usa: «{previa.nombre}» va antes y aplica "
                            "siempre que aplica esta. Cambia el orden o sus condiciones.",
                        )
                    )
                    break
            anteriores.append(regla)
    return avisos


def _comunas_sin_precio(version) -> list[dict]:
    """Comunas con reservas recientes (origen o destino) sin precio por ruta que las cubra."""
    cubiertas = set()
    for p in PrecioFijo.objects.filter(version=version).select_related(*LUGARES):
        for comuna, zona in ((p.origen_comuna, p.origen_zona), (p.destino_comuna, p.destino_zona)):
            if comuna:
                cubiertas.add(comuna.codigo)
            elif zona.tipo == TipoZona.COMUNAS:
                cubiertas |= set(zona.comunas.values_list("codigo", flat=True))
    if not cubiertas:
        return []
    desde = timezone.now() - timedelta(days=DIAS_RESERVAS)
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT c.codigo, c.nombre, COUNT(*) FROM viaje v JOIN comuna c "
            "ON ST_Contains(c.geometria, v.origen_geo::geometry) "
            "OR ST_Contains(c.geometria, v.destino_geo::geometry) "
            "WHERE v.empresa_id = %s AND v.creado_en >= %s AND c.geometria IS NOT NULL "
            "GROUP BY c.codigo, c.nombre ORDER BY COUNT(*) DESC",
            [version.empresa_id, desde],
        )
        filas = [f for f in cursor.fetchall() if f[0] not in cubiertas]
    if not filas:
        return []
    lista = ", ".join(f"{nombre} ({n})" for _, nombre, n in filas[:10])
    aviso = _item(
        "Precios por ruta",
        f"Comunas con reservas en los últimos {DIAS_RESERVAS} días sin precio por ruta "
        f"(caerán en las reglas): {lista}.",
    )
    # Pulido (DC-106): los códigos, para «Agregar estas rutas» sin leer el texto.
    return [{**aviso, "comunas": [codigo for codigo, _, _ in filas[:10]]}]


def revisar(version: VersionTarifa) -> dict:
    ctx = versiones.contexto(version)
    errores, avisos = [], []
    reglas = list(Regla.objects.filter(version=version).order_by("es_general", "orden", "id"))
    general = [r for r in reglas if r.es_general]
    if not general:
        errores.append(_item("Reglas", "Falta la regla general."))
    for regla in reglas:
        donde = "Regla general" if regla.es_general else f"Regla «{regla.nombre}»"
        errores += [_item(donde, e) for e in errores_condiciones(regla.condiciones, ctx)]
        errores += [_item(donde, e) for e in errores_formula(regla.formula, regla.parametros, ctx)]
        if regla.es_general and regla.formula == "HEREDADA":
            errores.append(_item(donde, "La regla general no puede heredar: no hay nada después de ella."))
    for recargo in Recargo.objects.filter(version=version, aplica=AplicaRecargo.AUTOMATICO):
        errores += [
            _item(f"Recargo «{recargo.nombre}»", e) for e in errores_condiciones(recargo.condiciones, ctx)
        ]
    for zona in Zona.objects.filter(version=version, tipo=TipoZona.COMUNAS):
        if not zona.comunas.exists():
            errores.append(_item(f"Zona «{zona.nombre}»", "No tiene comunas."))
    peajes = PoliticaPeajes.objects.filter(version=version).first()
    if peajes:
        errores += [_item("Peajes", e) for e in errores_condiciones(peajes.condiciones, ctx)]
        if peajes.modo == ModoPeajes.ESTIMADOS and not TramoPeaje.objects.filter(version=version).exists():
            avisos.append(
                _item("Peajes", "Los peajes son estimados pero no hay tramos: ningún viaje sumará peajes.")
            )
    avisos += _avisos_tapadas(version, reglas)
    for portico in Portico.objects.filter(version=version, valor_normal=0, valor_punta=0, valor_saturacion=0):
        avisos.append(_item(f"Pórtico «{portico.nombre}»", "No tiene valores."))
    vistos = {}
    for p in PrecioFijo.objects.filter(version=version).select_related(*LUGARES, "categoria"):
        o, d = _lugar_texto(p.origen_comuna, p.origen_zona), _lugar_texto(p.destino_comuna, p.destino_zona)
        clave = (frozenset({o, d}), p.categoria_id)
        if clave in vistos and (p.ambos_sentidos or vistos[clave].ambos_sentidos):
            avisos.append(
                _item(
                    "Precios por ruta",
                    "La misma ruta tiene precio en los dos sentidos; se usa el del "
                    f"sentido del viaje ({vistos[clave].precio} y {p.precio}).",
                )
            )
        vistos.setdefault(clave, p)
    avisos += _comunas_sin_precio(version)
    return {"errores": errores, "avisos": avisos}


# --- Diferencias entre versiones --------------------------------------------------------------------------


def _foto(version) -> dict[str, dict]:
    """Por tipo, {clave natural: valores comparables}."""
    if version is None:
        return {t: {} for t in ("precios_fijos", "reglas", "recargos", "zonas", "porticos")}
    return {
        "precios_fijos": {
            (
                _lugar_texto(p.origen_comuna, p.origen_zona),
                _lugar_texto(p.destino_comuna, p.destino_zona),
                p.categoria_id,
            ): (p.precio, p.ambos_sentidos, tuple(sorted(r.nombre for r in p.recargos.all())))
            for p in PrecioFijo.objects.filter(version=version)
            .select_related(*LUGARES)
            .prefetch_related("recargos")
        },
        "reglas": {
            r.nombre: (
                r.orden,
                r.activa,
                r.pasa_sobre_precios_fijos,
                r.condiciones,
                r.formula,
                r.parametros,
                r.minimo,
                r.maximo,
                r.redondeo,
                r.descuento_tipo,
                r.descuento_valor,
                str(r.vigente_desde),
                str(r.vigente_hasta),
                tuple(sorted(x.nombre for x in r.recargos.all())),
            )
            for r in Regla.objects.filter(version=version).prefetch_related("recargos")
        },
        "recargos": {
            r.nombre: (
                r.tipo,
                r.valor,
                r.unidad,
                r.cantidad_incluida,
                r.aplica,
                r.condiciones,
                r.tope,
                r.visible_pasajero,
                r.requiere_comprobante,
                r.activo,
            )
            for r in Recargo.objects.filter(version=version)
        },
        "zonas": {
            z.nombre: (z.tipo, z.geocerca_id, tuple(sorted(c.codigo for c in z.comunas.all())))
            for z in Zona.objects.filter(version=version).prefetch_related("comunas")
        },
        "porticos": {
            p.nombre: (p.valor_normal, p.valor_punta, p.valor_saturacion)
            for p in Portico.objects.filter(version=version)
        },
    }


def diferencias(antes: VersionTarifa | None, despues: VersionTarifa) -> dict:
    """Por tipo: cuántos se agregaron, quitaron y cambiaron de `antes` a `despues`."""
    a, d = _foto(antes), _foto(despues)
    resultado = {}
    for tipo in d:
        claves_a, claves_d = set(a[tipo]), set(d[tipo])
        resultado[tipo] = {
            "agregados": len(claves_d - claves_a),
            "quitados": len(claves_a - claves_d),
            "cambiados": sum(1 for k in claves_a & claves_d if a[tipo][k] != d[tipo][k]),
        }
    return resultado
