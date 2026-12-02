"""CC-28 (HU-81, DC-97): borrador y versiones de la tarifa.

Toda edición ocurre sobre el borrador de la empresa. Si no existe, la primera edición lo crea copiando la
versión vigente (o, la primera vez, con la política por defecto y una regla general por completar). Crear o
descartar el borrador bloquea la fila de la empresa, así dos ediciones simultáneas no crean dos borradores.
"""

from django.db import transaction
from django.db.models import Max

from apps.auditoria.models import Entidad
from apps.auditoria.servicios import registrar
from apps.convenios.models import Convenio
from apps.cuentas.models import Empresa
from apps.flota.models import CategoriaVehiculo
from apps.reservas.models import Canal

from .condiciones import Contexto
from .models import (
    Comuna,
    EstadoVersion,
    FranjaPeaje,
    PoliticaCobro,
    PoliticaPeajes,
    Portico,
    PrecioFijo,
    Recargo,
    Regla,
    TramoPeaje,
    VersionTarifa,
    Zona,
)

CREAR_BORRADOR = "CREAR_BORRADOR"


def vigente(empresa_id: int) -> VersionTarifa | None:
    return VersionTarifa.objects.filter(empresa_id=empresa_id, estado=EstadoVersion.VIGENTE).first()


def programada(empresa_id: int) -> VersionTarifa | None:
    return VersionTarifa.objects.filter(empresa_id=empresa_id, estado=EstadoVersion.PROGRAMADA).first()


def borrador(empresa_id: int) -> VersionTarifa | None:
    return VersionTarifa.objects.filter(empresa_id=empresa_id, estado=EstadoVersion.BORRADOR).first()


def para_leer(empresa_id: int) -> VersionTarifa | None:
    """Lo que muestran las pantallas: el borrador si hay; si no, la vigente."""
    return borrador(empresa_id) or vigente(empresa_id)


def auditar(usuario, version: VersionTarifa, accion: str, datos: dict | None = None, motivo=None) -> None:
    registrar(
        usuario=usuario,
        entidad=Entidad.TARIFA,
        entidad_id=version.pk,
        accion=accion,
        datos_previos=datos,
        motivo=motivo,
    )


def cambios(version: VersionTarifa) -> int:
    """Ediciones del borrador desde que se creó (las que verá «Revisar y publicar»)."""
    from apps.auditoria.models import Auditoria

    return (
        Auditoria.objects.filter(entidad=Entidad.TARIFA, entidad_id=version.pk)
        .exclude(accion=CREAR_BORRADOR)
        .count()
    )


def obtener_borrador(usuario) -> VersionTarifa:
    """El borrador de la empresa del usuario, creándolo si no existe."""
    existente = borrador(usuario.empresa_id)
    if existente:
        return existente
    with transaction.atomic():
        Empresa.objects.select_for_update().get(pk=usuario.empresa_id)
        existente = borrador(usuario.empresa_id)  # otro lo creó mientras esperábamos el bloqueo
        if existente:
            return existente
        ultimo = (
            VersionTarifa.objects.filter(empresa_id=usuario.empresa_id).aggregate(n=Max("numero"))["n"] or 0
        )
        nuevo = VersionTarifa.objects.create(
            empresa_id=usuario.empresa_id, numero=ultimo + 1, creada_por=usuario
        )
        # Si hay una versión programada, se parte de ella: es la que regirá después.
        base = programada(usuario.empresa_id) or vigente(usuario.empresa_id)
        if base:
            copiar(base, nuevo)
        else:
            _iniciar(nuevo)
        auditar(usuario, nuevo, CREAR_BORRADOR, {"desde_version": base.numero if base else None})
    return nuevo


def _iniciar(version: VersionTarifa) -> None:
    """Primera versión: políticas por defecto y la regla general, que la empresa debe completar."""
    PoliticaCobro.objects.create(version=version)
    PoliticaPeajes.objects.create(version=version)
    Regla.objects.create(version=version, nombre="Regla general", es_general=True, formula="KM_TIEMPO")


def descartar_borrador(usuario) -> bool:
    with transaction.atomic():
        Empresa.objects.select_for_update().get(pk=usuario.empresa_id)
        actual = borrador(usuario.empresa_id)
        if actual is None:
            return False
        auditar(usuario, actual, "DESCARTAR_BORRADOR", {"numero": actual.numero})
        actual.delete()
    return True


def _clonar(objeto, **cambios):
    objeto.pk = None
    objeto._state.adding = True
    # Sin esto, las relaciones precargadas del original harían creer que la copia ya las tiene.
    objeto._prefetched_objects_cache = {}
    for campo, valor in cambios.items():
        setattr(objeto, campo, valor)
    objeto.save()
    return objeto


def copiar(origen: VersionTarifa, destino: VersionTarifa) -> None:
    """Copia todo el contenido de `origen` en `destino`, reasignando zonas, recargos y pórticos."""
    destino.usar_precios_fijos = origen.usar_precios_fijos
    destino.avisos_aceptados = list(origen.avisos_aceptados)  # DC-106: siguen aceptados mientras no cambien
    destino.save(update_fields=["usar_precios_fijos", "avisos_aceptados"])
    zonas = {}
    for zona in Zona.objects.filter(version=origen).prefetch_related("comunas"):
        comunas = list(zona.comunas.all())
        anterior = zona.pk
        zonas[anterior] = _clonar(zona, version=destino)
        zonas[anterior].comunas.set(comunas)
    recargos = {r.pk: _clonar(r, version=destino) for r in Recargo.objects.filter(version=origen)}
    porticos = {p.pk: _clonar(p, version=destino) for p in Portico.objects.filter(version=origen)}

    def _recargos_de(objeto) -> list:
        return [recargos[r] for r in objeto.recargos.values_list("pk", flat=True)]

    for precio in PrecioFijo.objects.filter(version=origen):
        suyos = _recargos_de(precio)
        nuevo = _clonar(
            precio,
            version=destino,
            origen_zona=zonas.get(precio.origen_zona_id),
            destino_zona=zonas.get(precio.destino_zona_id),
        )
        nuevo.recargos.set(suyos)
    for regla in Regla.objects.filter(version=origen):
        suyos = _recargos_de(regla)
        _clonar(regla, version=destino).recargos.set(suyos)
    for tramo in TramoPeaje.objects.filter(version=origen):
        suyos = [porticos[p] for p in tramo.porticos.values_list("pk", flat=True)]
        _clonar(
            tramo, version=destino, zona_a=zonas[tramo.zona_a_id], zona_b=zonas[tramo.zona_b_id]
        ).porticos.set(suyos)
    for franja in FranjaPeaje.objects.filter(version=origen):
        _clonar(franja, version=destino)
    for politica in (PoliticaCobro, PoliticaPeajes):
        actual = politica.objects.filter(version=origen).first()
        _clonar(actual, version=destino) if actual else politica.objects.create(version=destino)


def contexto(version: VersionTarifa) -> Contexto:
    """Con qué se comparan los valores de las condiciones y de las tablas de esta versión."""
    empresa_id = version.empresa_id
    return Contexto(
        zonas=set(Zona.objects.filter(version=version).values_list("nombre", flat=True)),
        comunas=set(Comuna.objects.values_list("codigo", flat=True)),
        convenios=set(Convenio.objects.filter(empresa_id=empresa_id).values_list("pk", flat=True)),
        categorias=set(CategoriaVehiculo.objects.filter(empresa_id=empresa_id).values_list("pk", flat=True)),
        canales=set(Canal.values),
    )
