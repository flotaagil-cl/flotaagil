import { paredDe } from '../hora/hora';
import c from './controles.module.css';

export type Guardado = { estado: 'inactivo' } | { estado: 'guardando' } | { estado: 'guardado'; en: Date } | { estado: 'error'; mensaje: string };

/** hh:mm en hora de Santiago (src/hora), no la del navegador. */
function hora(fecha: Date): string {
  const p = paredDe(fecha.getTime());
  return `${String(p.hora).padStart(2, '0')}:${String(p.minuto).padStart(2, '0')}`;
}

/** «Guardando… / Guardado en el borrador hh:mm» de las pantallas que guardan solas. Se anuncia sin interrumpir. */
export function EstadoGuardado({ guardado, donde = 'en el borrador' }: { guardado: Guardado; donde?: string }) {
  const texto =
    guardado.estado === 'guardando'
      ? 'Guardando…'
      : guardado.estado === 'guardado'
        ? `Guardado ${donde} ${hora(guardado.en)}`
        : guardado.estado === 'error'
          ? guardado.mensaje
          : '';
  return (
    <p className={c.estadoGuardado} role="status" aria-live="polite" data-estado={guardado.estado}>
      {texto}
    </p>
  );
}
