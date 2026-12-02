/**
 * Pulido de Tarifas: tarjeta «Precio» del formulario de reserva. Se calcula en vivo con la tarifa vigente (como el
 * simulador) y no guarda nada: de dónde sale, el desglose y si queda confirmado o por calcular.
 */

import type { UseQueryResult } from '@tanstack/react-query';
import { Aviso } from '../../componentes/Aviso';
import { Icono } from '../../diseno/Icono';
import { textoMonto } from '../../diseno/monto';
import type { PrecioEstimado } from './api';
import p from './precio.module.css';

const ORIGENES: Record<string, string> = {
  PRECIO_FIJO: 'Precio por ruta',
  REGLA: 'Regla',
  GENERAL: 'Regla general',
  MANUAL: 'Precio manual',
};

interface Punto {
  lat: number;
  lon: number;
}

/** Solo un enlace a Google Maps con el origen y el destino (sin API ni clave). */
function enlaceGoogleMaps(origen: Punto, destino: Punto): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${origen.lat},${origen.lon}&destination=${destino.lat},${destino.lon}`;
}

interface Props {
  precio: UseQueryResult<PrecioEstimado>;
  origen: Punto | null;
  destino: Punto | null;
}

export function PrecioEnVivo({ precio, origen, destino }: Props) {
  const datos = precio.data;
  const c = datos?.cotizacion;
  return (
    <section className={p.enVivo} aria-labelledby="precio-en-vivo" aria-live="polite" aria-busy={precio.isFetching || undefined}>
      <div className={p.enVivoCabecera}>
        <h2 id="precio-en-vivo">Precio</h2>
        {origen && destino && (
          <a className={p.enlaceMapa} href={enlaceGoogleMaps(origen, destino)} target="_blank" rel="noopener noreferrer">
            <Icono nombre="mapa" tamano={16} /> Ver ruta en Google Maps
          </a>
        )}
      </div>
      {!origen || !destino ? (
        <p className={p.nota}>Elige el origen y el destino de las sugerencias para ver el precio.</p>
      ) : precio.isError ? (
        <p className={p.nota}>No se pudo calcular el precio ahora; se calcula al guardar.</p>
      ) : !datos ? (
        <p className={p.nota}>Calculando…</p>
      ) : datos.sin_tarifa ? (
        <p className={p.nota}>La empresa aún no publica una tarifa: el precio se indica a mano.</p>
      ) : datos.queda === 'POR_CALCULAR' || !c ? (
        <>
          <p className={p.totalEnVivo}>Sin precio hasta ingresar los km</p>
          {c?.por_calcular && <p className={p.nota}>{c.por_calcular}</p>}
        </>
      ) : (
        <>
          <p className={p.totalEnVivo}>{textoMonto(c.total)}</p>
          <p className={p.nota}>
            Sale de:{' '}
            {c.nombre.startsWith('Precio') ? (
              <strong>{c.nombre}</strong>
            ) : (
              <>
                <strong>{ORIGENES[c.origen_precio ?? ''] ?? '—'}</strong> «{c.nombre}»
              </>
            )}
          </p>
          <ul className={p.desgloseEnVivo} aria-label="Desglose del precio">
            {c.lineas.map((linea, i) => (
              <li key={i}>
                <span>{linea.concepto}</span>
                <span>{textoMonto(linea.monto)}</span>
              </li>
            ))}
          </ul>
          <p className={p.estadoEnVivo} data-queda={datos.queda}>
            {datos.queda === 'AL_TERMINAR'
              ? 'Precio estimado: queda confirmado al terminar, con los km reales del viaje.'
              : 'Queda confirmado al confirmar la reserva.'}
          </p>
        </>
      )}
      {datos?.pide_km && <Aviso>Esta tarifa cobra por km: ingresa los km y minutos de la ruta.</Aviso>}
    </section>
  );
}
