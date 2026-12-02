/**
 * CC-28 (HU-85, DC-103): lo que se le cobrará al pasajero, si la empresa lo muestra (si no, la API manda null y
 * no se dibuja nada). Nunca presenta como definitivo un monto que puede cambiar: «Precio estimado» y «Precio por
 * confirmar» lo dicen con su nota.
 */

import type { components } from '../api/esquema';
import p from './PrecioPasajero.module.css';

export type PrecioPasajero = components['schemas']['PrecioPasajero'];

const formato = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

interface Props {
  precio: PrecioPasajero | null | undefined;
  /** En vehículos separados el precio es el de cada vehículo. */
  porVehiculo?: boolean;
  compacto?: boolean;
}

export function PrecioDelPasajero({ precio, porVehiculo = false, compacto = false }: Props) {
  if (!precio) return null;
  const titulo = precio.tipo === 'TOTAL' ? 'Total a pagar' : precio.tipo === 'ESTIMADO' ? 'Precio estimado' : 'Precio por confirmar';
  const monto = precio.tarifa ?? (precio.total !== null ? formato.format(precio.total) : null);
  const lineas = precio.tipo !== 'POR_CONFIRMAR' && !compacto && precio.lineas.length > 1 ? precio.lineas : [];
  return (
    <section className={p.precio} data-tipo={precio.tipo} data-compacto={compacto || undefined} aria-label={titulo}>
      <p className={p.encabezado}>
        <span className={p.titulo}>{titulo}</span>
        {monto && (
          <strong className={p.monto}>
            {monto}
            {porVehiculo && monto ? <span className={p.nota}> por vehículo</span> : null}
          </strong>
        )}
      </p>
      {lineas.length > 0 && (
        <dl className={p.lineas}>
          {lineas.map((linea, i) => (
            <div key={i}>
              <dt>{linea.concepto}</dt>
              <dd>{formato.format(linea.monto)}</dd>
            </div>
          ))}
        </dl>
      )}
      {precio.nota && <p className={p.nota}>{precio.nota}</p>}
    </section>
  );
}
