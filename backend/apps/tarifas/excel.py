"""CC-28 (HU-81): importar y exportar precios fijos y pórticos en Excel (.xlsx), con `openpyxl`.

Todo o nada, como la carga por CSV de flota: se valida cada fila y solo se guarda si ninguna tiene errores.
Sin `confirmar` se entrega el informe para revisarlo. Una ruta (o un pórtico) que ya existe se actualiza; las
demás se agregan. Nada se borra al importar.
"""

import io
import unicodedata
import zipfile

from django.db import transaction
from openpyxl import Workbook, load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from rest_framework.exceptions import ValidationError

from apps.flota.models import CategoriaVehiculo

from .models import Comuna, Portico, PrecioFijo, VersionTarifa, Zona

MAX_FILAS = 2000
MAX_BYTES = 5 * 1024 * 1024
TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
FORMATO_PESOS = '"$"#,##0'

COLUMNAS_PRECIOS = ["Desde", "Hasta", "Precio", "Ambos sentidos", "Categoría"]
COLUMNAS_PORTICOS = ["Nombre", "Normal", "Punta", "Saturación"]


def normalizar(texto) -> str:
    """Sin tildes, sin mayúsculas y sin espacios de más: «Ñuñoa» y «nunoa» calzan."""
    sin_tildes = unicodedata.normalize("NFKD", str(texto or "")).encode("ascii", "ignore").decode()
    return " ".join(sin_tildes.lower().split())


def _texto(valor) -> str:
    if valor is None:
        return ""
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    return str(valor).strip()


def leer(archivo, columnas: list[str]) -> list[tuple[int, dict]]:
    """(fila en Excel, {columna: texto}) de la primera hoja. ValidationError si el archivo no sirve."""
    if archivo.size > MAX_BYTES:
        raise ValidationError({"archivo": ["El archivo pesa más de 5 MB."]})
    try:
        libro = load_workbook(archivo, read_only=True, data_only=True)
    except (InvalidFileException, zipfile.BadZipFile, KeyError, OSError) as error:
        raise ValidationError({"archivo": ["No es una planilla .xlsx válida."]}) from error
    hoja = libro.worksheets[0]
    filas = hoja.iter_rows(values_only=True)
    encabezado = [normalizar(c) for c in next(filas, ())]
    esperadas = {normalizar(c): c for c in columnas}
    faltan = [c for clave, c in esperadas.items() if clave not in encabezado]
    if faltan:
        raise ValidationError({"archivo": [f"Faltan columnas: {', '.join(faltan)}."]})
    posicion = {esperadas[c]: i for i, c in enumerate(encabezado) if c in esperadas}
    resultado = []
    for numero, valores in enumerate(filas, start=2):
        fila = {col: _texto(valores[i]) if i < len(valores) else "" for col, i in posicion.items()}
        if not any(fila.values()):
            continue
        if len(resultado) == MAX_FILAS:
            raise ValidationError({"archivo": [f"El archivo tiene más de {MAX_FILAS} filas."]})
        resultado.append((numero, fila))
    libro.close()
    if not resultado:
        raise ValidationError({"archivo": ["El archivo no tiene filas."]})
    return resultado


def _monto(texto: str) -> int | None:
    limpio = texto.replace("$", "").replace(".", "").replace(" ", "")
    return int(limpio) if limpio.isdigit() else None


def _si_no(texto: str) -> bool | None:
    return {"": True, "si": True, "no": False}.get(normalizar(texto))


class _Lugares:
    """«Desde» y «Hasta»: «Zona Oriente» o el nombre de una zona; si no, una comuna por nombre o código."""

    def __init__(self, version: VersionTarifa):
        self.zonas = {normalizar(z.nombre): z for z in Zona.objects.filter(version=version)}
        self.comunas = {}
        for comuna in Comuna.objects.all():
            self.comunas[normalizar(comuna.nombre)] = comuna
            self.comunas[comuna.codigo] = comuna

    def resolver(self, texto: str) -> tuple[Comuna | None, Zona | None]:
        clave = normalizar(texto)
        if clave.startswith("zona "):
            return None, self.zonas.get(clave[5:])
        if clave in self.zonas:
            return None, self.zonas[clave]
        return self.comunas.get(clave), None


def _informe(filas, errores_por_fila, guardadas=0) -> dict:
    con_errores = sum(1 for e in errores_por_fila if e)
    return {
        "filas": [
            {"fila": n, "datos": d, "errores": e} for (n, d), e in zip(filas, errores_por_fila, strict=True)
        ],
        "validas": len(filas) - con_errores,
        "con_errores": con_errores,
        "guardadas": guardadas,
    }


def importar_precios(version: VersionTarifa, filas, *, confirmar: bool) -> dict:
    lugares = _Lugares(version)
    categorias = {
        normalizar(c.nombre): c for c in CategoriaVehiculo.objects.filter(empresa_id=version.empresa_id)
    }
    vistas, errores, listos = {}, [], []
    for numero, fila in filas:
        problemas, datos = [], {}
        for lado, columna in (("origen", "Desde"), ("destino", "Hasta")):
            comuna, zona = lugares.resolver(fila["Desde" if lado == "origen" else "Hasta"])
            if comuna is None and zona is None:
                problemas.append(f"{columna}: «{fila[columna]}» no es una comuna ni una zona de la tarifa.")
            datos[f"{lado}_comuna"], datos[f"{lado}_zona"] = comuna, zona
        precio = _monto(fila["Precio"])
        if precio is None:
            problemas.append("Precio: debe ser un monto entero, por ejemplo 23000.")
        sentido = _si_no(fila["Ambos sentidos"])
        if sentido is None:
            problemas.append("Ambos sentidos: escribe Sí o No.")
        nombre_categoria = normalizar(fila["Categoría"])
        categoria = None
        if nombre_categoria not in ("", "todos"):
            categoria = categorias.get(nombre_categoria)
            if categoria is None:
                problemas.append(f"Categoría: «{fila['Categoría']}» no existe.")
        datos["categoria"] = categoria
        llave = tuple(getattr(v, "pk", None) for v in datos.values())
        if not problemas and llave in vistas:
            problemas.append(f"Ruta repetida en el archivo (fila {vistas[llave]}).")
        vistas.setdefault(llave, numero)
        errores.append(problemas)
        if not problemas:
            listos.append((datos, precio, sentido))
    if not confirmar or any(errores):
        return _informe(filas, errores)
    with transaction.atomic():
        for datos, precio, sentido in listos:
            PrecioFijo.objects.update_or_create(
                version=version, **datos, defaults={"precio": precio, "ambos_sentidos": sentido}
            )
    return _informe(filas, errores, guardadas=len(listos))


def importar_porticos(version: VersionTarifa, filas, *, confirmar: bool) -> dict:
    vistos, errores, listos = {}, [], []
    for numero, fila in filas:
        problemas = []
        nombre = " ".join(fila["Nombre"].split())
        if not nombre:
            problemas.append("Nombre: no puede quedar vacío.")
        elif len(nombre) > 80:
            problemas.append("Nombre: hasta 80 caracteres.")
        valores = {}
        for columna, campo in (
            ("Normal", "valor_normal"),
            ("Punta", "valor_punta"),
            ("Saturación", "valor_saturacion"),
        ):
            valores[campo] = _monto(fila[columna])
            if valores[campo] is None:
                problemas.append(f"{columna}: debe ser un monto entero.")
        if nombre and normalizar(nombre) in vistos:
            problemas.append(f"Pórtico repetido en el archivo (fila {vistos[normalizar(nombre)]}).")
        vistos.setdefault(normalizar(nombre), numero)
        errores.append(problemas)
        if not problemas:
            listos.append((nombre, valores))
    if not confirmar or any(errores):
        return _informe(filas, errores)
    with transaction.atomic():
        existentes = {normalizar(p.nombre): p for p in Portico.objects.filter(version=version)}
        for nombre, valores in listos:
            actual = existentes.get(normalizar(nombre))
            if actual:
                Portico.objects.filter(pk=actual.pk).update(**valores)
            else:
                Portico.objects.create(version=version, nombre=nombre, **valores)
    return _informe(filas, errores, guardadas=len(listos))


def _libro(titulo: str, columnas: list[str], filas: list[list], montos: set[int]) -> bytes:
    libro = Workbook()
    hoja = libro.active
    hoja.title = titulo
    hoja.append(columnas)
    for fila in filas:
        hoja.append(fila)
    hoja.freeze_panes = "A2"
    hoja.auto_filter.ref = hoja.dimensions
    for indice, columna in enumerate(columnas, start=1):
        letra = hoja.cell(row=1, column=indice).column_letter
        hoja.column_dimensions[letra].width = max(14, len(columna) + 4)
        if indice in montos:
            for (celda,) in hoja.iter_rows(min_row=2, min_col=indice, max_col=indice):
                celda.number_format = FORMATO_PESOS
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


def _texto_lugar(comuna, zona) -> str:
    return comuna.nombre if comuna else f"Zona {zona.nombre}"


def exportar_precios(version: VersionTarifa) -> bytes:
    precios = PrecioFijo.objects.filter(version=version).select_related(
        "origen_comuna", "origen_zona", "destino_comuna", "destino_zona", "categoria"
    )
    filas = [
        [
            _texto_lugar(p.origen_comuna, p.origen_zona),
            _texto_lugar(p.destino_comuna, p.destino_zona),
            p.precio,
            "Sí" if p.ambos_sentidos else "No",
            p.categoria.nombre if p.categoria else "Todos",
        ]
        for p in precios
    ]
    return _libro("Precios por ruta", COLUMNAS_PRECIOS, filas, montos={3})


def exportar_porticos(version: VersionTarifa) -> bytes:
    filas = [
        [p.nombre, p.valor_normal, p.valor_punta, p.valor_saturacion]
        for p in Portico.objects.filter(version=version)
    ]
    return _libro("Pórticos", COLUMNAS_PORTICOS, filas, montos={2, 3, 4})
