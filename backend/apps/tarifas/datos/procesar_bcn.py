"""DC-102 / DC-105: genera comunas-rm-bcn.geojson desde la capa «División comunal» de la BCN.

Corre dentro del contenedor del backend (usa GDAL y GEOS de GeoDjango), desde /app, con el shapefile ya
descomprimido en /tmp/comunas_bcn/ (los pasos están en datos/README.md):

    python apps/tarifas/datos/procesar_bcn.py /tmp/comunas_bcn/comunas.shp <salida.geojson>

Toma la Región Metropolitana (`codregion` 13), simplifica a 10 m en el sistema de origen (EPSG:3857, en
metros), pasa a WGS 84 y guarda `codigo` (CUT de 5 dígitos), `nombre` y `region`, ordenado por código.
"""

import json
import os
import sys


def procesar(shapefile: str, salida: str) -> int:
    from django.contrib.gis.gdal import DataSource

    rasgos = []
    for rasgo in DataSource(shapefile)[0]:
        if rasgo.get("codregion") != 13:
            continue
        geometria = rasgo.geom.geos.simplify(10, preserve_topology=True)
        geometria.transform(4326)
        rasgos.append(
            {
                "type": "Feature",
                "properties": {
                    "codigo": str(rasgo.get("cod_comuna")).zfill(5),
                    "nombre": rasgo.get("Comuna"),
                    "region": "Metropolitana",
                },
                "geometry": json.loads(geometria.geojson),
            }
        )
    rasgos.sort(key=lambda r: r["properties"]["codigo"])
    with open(salida, "w", encoding="utf-8") as archivo:
        json.dump({"type": "FeatureCollection", "features": rasgos}, archivo, ensure_ascii=False)
        archivo.write("\n")
    return len(rasgos)


if __name__ == "__main__":
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    sys.path.insert(0, os.getcwd())
    import django

    django.setup()
    print(f"{procesar(sys.argv[1], sys.argv[2])} comunas escritas en {sys.argv[2]}")
