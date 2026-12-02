# Catálogo de comunas (DC-102, DC-105)

`comunas-rm-bcn.geojson`: las 52 comunas de la Región Metropolitana, con `codigo` (CUT de 5 dígitos), `nombre`, `region` y su polígono en WGS 84, simplificado a 10 m. La migración `tarifas/0003` lo carga cuando el catálogo está vacío; `manage.py cargar_comunas` lo vuelve a cargar para actualizarlo.

## Fuente

- **Capa:** «División comunal», Biblioteca del Congreso Nacional de Chile (BCN), Sistema de Información Territorial, mapas vectoriales: <https://www.bcn.cl/siit/mapas_vectoriales>.
- **Archivo:** `comunas_final.zip` (shapefile en EPSG:3857), descargado el 01-12-2026 desde <https://www.bcn.cl/obtienearchivo?id=repositorio/10221/10396/5/comunas_final.zip>.
- **Condiciones:** uso libre citando a la BCN como fuente. Los límites son referenciales.
- **Atribución** (se muestra en Tarifas › Zonas): «Límites comunales: Biblioteca del Congreso Nacional de Chile (referenciales)».

## Cómo se regenera

1. Descargar y descomprimir `comunas_final.zip`.
2. Copiar el shapefile al contenedor del backend, por ejemplo en `/tmp/comunas_bcn/`. Desde Git Bash, anteponer `MSYS_NO_PATHCONV=1` a `docker exec` y `docker cp`: sin eso, `/tmp/...` se convierte en una ruta de Windows (`C:/Users/.../Temp/...`) que, dentro del contenedor, se crea relativa a `/app`, es decir, en `backend/`.
3. Dentro del contenedor, desde `/app`:

   ```
   python apps/tarifas/datos/procesar_bcn.py /tmp/comunas_bcn/comunas.shp apps/tarifas/datos/comunas-rm-bcn.geojson
   ```

4. Cargarlo en una base que ya tiene comunas con `python manage.py cargar_comunas`.
