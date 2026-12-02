"""CC-28 (HU-82): de la base al motor. Carga una versión como `calculo.Tarifa`, ubica un punto en su comuna y
sus zonas, sabe si un día es feriado y cotiza. El motor (`calculo.py`) no consulta la base.

Una versión publicada no cambia (solo se edita el borrador), así que su carga se guarda en memoria por su id.
"""

from datetime import date
from functools import lru_cache

import holidays
from django.contrib.gis.geos import Point
from django.db import connection

from . import calculo
from .models import (
    Comuna,
    EstadoVersion,
    FeriadoEmpresa,
    FranjaPeaje,
    PoliticaCobro,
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


def _lugar(comuna, zona) -> calculo.Lugar:
    return calculo.Lugar(comuna=comuna.codigo) if comuna else calculo.Lugar(zona=zona.nombre)


def _nombre_lugar(comuna, zona) -> str:
    return comuna.nombre if comuna else f"zona {zona.nombre}"


def _cargar(version: VersionTarifa) -> calculo.Tarifa:
    precios = tuple(
        calculo.PrecioFijo(
            id=p.pk,
            origen=_lugar(p.origen_comuna, p.origen_zona),
            destino=_lugar(p.destino_comuna, p.destino_zona),
            precio=p.precio,
            ambos_sentidos=p.ambos_sentidos,
            categoria_id=p.categoria_id,
            recargos=tuple(r.pk for r in p.recargos.all()),
            nombre=f"Precio por ruta {_nombre_lugar(p.origen_comuna, p.origen_zona)} → "
            f"{_nombre_lugar(p.destino_comuna, p.destino_zona)}",
        )
        for p in PrecioFijo.objects.filter(version=version)
        .select_related("origen_comuna", "origen_zona", "destino_comuna", "destino_zona")
        .prefetch_related("recargos")
    )
    reglas = tuple(
        calculo.Regla(
            id=r.pk,
            nombre=r.nombre,
            formula=r.formula,
            parametros=r.parametros,
            orden=r.orden,
            nombre_publico=r.nombre_publico,
            activa=r.activa,
            pasa_sobre_precios_fijos=r.pasa_sobre_precios_fijos,
            es_general=r.es_general,
            vigente_desde=r.vigente_desde,
            vigente_hasta=r.vigente_hasta,
            condiciones=tuple(r.condiciones),
            minimo=r.minimo,
            maximo=r.maximo,
            redondeo=r.redondeo,
            descuento_tipo=r.descuento_tipo,
            descuento_valor=r.descuento_valor,
            recargos=tuple(x.pk for x in r.recargos.all()),
        )
        for r in Regla.objects.filter(version=version).prefetch_related("recargos")
    )
    recargos = {
        r.pk: calculo.Recargo(
            id=r.pk,
            nombre=r.nombre,
            tipo=r.tipo,
            valor=r.valor,
            aplica=r.aplica,
            unidad=r.unidad,
            cantidad_incluida=r.cantidad_incluida,
            condiciones=tuple(r.condiciones),
            tope=r.tope,
            visible_pasajero=r.visible_pasajero,
            activo=r.activo,
            orden=r.orden,
        )
        for r in Recargo.objects.filter(version=version)
    }
    politica = PoliticaPeajes.objects.filter(version=version).first() or PoliticaPeajes(version=version)
    peajes = calculo.Peajes(
        modo=politica.modo,
        paga=politica.paga,
        monto_fijo=politica.monto_fijo,
        condiciones=tuple(politica.condiciones),
        porticos={
            p.pk: (p.nombre, p.valor_normal, p.valor_punta, p.valor_saturacion)
            for p in Portico.objects.filter(version=version)
        },
        tramos=tuple(
            (t.zona_a.nombre, t.zona_b.nombre, tuple(p.pk for p in t.porticos.all()))
            for t in TramoPeaje.objects.filter(version=version)
            .select_related("zona_a", "zona_b")
            .prefetch_related("porticos")
        ),
        franjas=tuple(
            (tuple(f.dias), f.desde, f.hasta, f.tipo) for f in FranjaPeaje.objects.filter(version=version)
        ),
    )
    cobro = PoliticaCobro.objects.filter(version=version).first()
    return calculo.Tarifa(
        version_id=version.pk,
        numero=version.numero,
        reglas=tuple(sorted(reglas, key=lambda r: (r.es_general, r.orden, r.id))),
        precios=precios,
        recargos=recargos,
        peajes=peajes,
        redondeo=cobro.redondeo if cobro else 0,
        usar_precios_fijos=version.usar_precios_fijos,
    )


@lru_cache(maxsize=64)
def _cargar_publicada(version_id: int) -> calculo.Tarifa:
    return _cargar(VersionTarifa.objects.get(pk=version_id))


def cargar(version: VersionTarifa) -> calculo.Tarifa:
    """El borrador se lee siempre de nuevo; una versión publicada, una sola vez por proceso."""
    if version.estado == EstadoVersion.BORRADOR:
        return _cargar(version)
    return _cargar_publicada(version.pk)


def comuna_de(punto: Point) -> str | None:
    """Código CUT de la comuna que contiene el punto, o None (DC-88)."""
    comuna = Comuna.objects.filter(geometria__contains=punto).only("codigo").first()
    return comuna.codigo if comuna else None


def zonas_de(version: VersionTarifa, comuna: str | None, punto: Point | None) -> frozenset[str]:
    """Las zonas de la versión que incluyen la comuna o, si son de área, el punto."""
    nombres = set()
    if comuna:
        nombres |= set(
            Zona.objects.filter(version=version, tipo=TipoZona.COMUNAS, comunas__codigo=comuna).values_list(
                "nombre", flat=True
            )
        )
    if punto is not None:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT z.nombre FROM zona z JOIN geocerca g ON g.id = z.geocerca_id "
                "WHERE z.version_id = %s AND z.tipo = 'AREA' "
                "AND ST_Covers(g.poligono, ST_GeogFromText(%s))",
                [version.pk, f"SRID=4326;POINT({punto.x} {punto.y})"],
            )
            nombres |= {fila[0] for fila in cursor.fetchall()}
    return frozenset(nombres)


def es_feriado(empresa_id: int, dia: date) -> bool:
    """Feriado nacional de Chile (librería `holidays`) o feriado propio de la empresa (DC-92)."""
    return (
        dia in holidays.country_holidays("CL", years=dia.year)
        or FeriadoEmpresa.objects.filter(empresa_id=empresa_id, fecha=dia).exists()
    )
