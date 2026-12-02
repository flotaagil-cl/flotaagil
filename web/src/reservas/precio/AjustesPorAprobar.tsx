/**
 * Pulido de Tarifas: cuántos ajustes de conductores esperan aprobación. No hay un evento de WebSocket para ellos,
 * así que se consulta cada 30 s (la misma consulta de la bandeja). Sin ajustes no se dibuja nada.
 */

import { Link } from 'react-router';
import { useAjustesPendientes } from './api';

export function AjustesPorAprobar({ className }: { className?: string }) {
  const ajustes = useAjustesPendientes();
  const total = ajustes.data?.length ?? 0;
  if (!total) return null;
  return <span className={className}>{` ${total} por aprobar`}</span>;
}

/** En Inicio: el aviso con enlace a la bandeja. */
export function AvisoAjustesPorAprobar({ className }: { className?: string }) {
  const ajustes = useAjustesPendientes();
  const total = ajustes.data?.length ?? 0;
  if (!total) return null;
  return (
    <Link to="/reservas/ajustes" className={className}>
      {total} {total === 1 ? 'ajuste de conductor espera' : 'ajustes de conductores esperan'} aprobación · Revisar
    </Link>
  );
}
