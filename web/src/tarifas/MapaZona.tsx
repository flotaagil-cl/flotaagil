/**
 * Pulido de Tarifas: mapa pequeño de una zona en su tarjeta. Leaflet con solo el contorno, sin teselas: DC-71 deja
 * las teselas de OpenStreetMap para desarrollo, así que aquí no se piden. Se carga al quedar a la vista.
 */

import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { resultado } from '../api/resultado';
import { cargarLeaflet } from '../mapa/osm';
import { useApi } from '../sesion/SesionProvider';
import { CLAVE } from './api';
import t from './tarifas.module.css';

function colorDe(variable: string, respaldo: string): string {
  const valor = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return valor || respaldo;
}

export function MapaZona({ id, nombre }: { id: number; nombre: string }) {
  const api = useApi();
  const caja = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const nodo = caja.current;
    if (!nodo || typeof IntersectionObserver === 'undefined') return;
    const observador = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) {
        setVisible(true);
        observador.disconnect();
      }
    });
    observador.observe(nodo);
    return () => observador.disconnect();
  }, []);

  const forma = useQuery({
    queryKey: [...CLAVE, 'zonas', id, 'forma'],
    queryFn: () => resultado(api.GET('/api/tarifas/zonas/{id}/forma/', { params: { path: { id } } })),
    enabled: visible,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    const geometria = forma.data?.geometria;
    if (!geometria || !caja.current) return;
    let mapa: import('leaflet').Map | undefined;
    let vigente = true;
    void cargarLeaflet().then((L) => {
      if (!vigente || !caja.current) return;
      mapa = L.map(caja.current, {
        attributionControl: false,
        zoomControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        keyboard: false,
        touchZoom: false,
      });
      const capa = L.geoJSON(geometria as GeoJSON.GeoJsonObject, {
        style: { color: colorDe('--acento', 'currentColor'), weight: 2, fillOpacity: 0.25 },
      }).addTo(mapa);
      mapa.fitBounds(capa.getBounds(), { padding: [6, 6] });
    });
    return () => {
      vigente = false;
      mapa?.remove();
    };
  }, [forma.data]);

  return (
    <div ref={caja} className={t.mapaZona} role="img" aria-label={`Forma de la zona ${nombre}`}>
      {forma.data && !forma.data.geometria && <span className={t.mapaZonaVacio}>Sin forma</span>}
    </div>
  );
}
