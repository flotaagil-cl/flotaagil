import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { resultado } from '../api/resultado';
import { useApi } from '../sesion/SesionProvider';
import { sonarAlerta } from './sonido';
import estilos from './alertas.module.css';
import { esVistaOperativa } from './vistasOperativas';

/** Cada cuánto se revisan. El vuelo se consulta como mucho cada 10 min: no hace falta un canal en vivo. */
export const REVISION_MS = 15_000;

const CLAVE = ['alertas', 'pendientes'] as const;
const TITULOS = {
  ETA_CAMBIADA: 'Cambió la llegada del vuelo',
  VUELO_CANCELADO: 'Vuelo cancelado',
  VUELO_DESVIADO: 'Vuelo desviado',
  SIN_DATOS: 'Vuelo sin datos',
} as const;

/**
 * HU-28: alerta visual y sonora. Cada alerta enlaza a su reserva y se marca como atendida.
 * CC-20: el banner solo se dibuja en las vistas operativas; la revisión y el sonido siguen activos en todo el panel.
 */
export function AlertasVuelo() {
  const api = useApi();
  const { pathname } = useLocation();
  const cliente = useQueryClient();
  const [falla, setFalla] = useState(false);
  const consulta = useQuery({
    queryKey: CLAVE,
    queryFn: () => resultado(api.GET('/api/alertas/', { params: { query: { pendientes: true } } })),
    refetchInterval: REVISION_MS,
    retry: false,
  });
  const atender = useMutation({
    mutationFn: (id: number) => resultado(api.POST('/api/alertas/{id}/atender/', { params: { path: { id } } })),
    onSuccess: () => {
      setFalla(false);
      void cliente.invalidateQueries({ queryKey: CLAVE });
      void cliente.invalidateQueries({ queryKey: ['viajes'] });
      void cliente.invalidateQueries({ queryKey: ['vuelos-de-hoy'] });
    },
    onError: () => setFalla(true),
  });

  const alertas = consulta.data?.results ?? [];
  const conocidas = useRef<Set<number> | null>(null);
  const ids = alertas.map((a) => a.id).join(',');
  useEffect(() => {
    if (!consulta.isSuccess) return;
    const actuales = new Set(ids ? ids.split(',').map(Number) : []);
    // Lo que ya estaba al abrir el panel se ve, pero no suena. Lo nuevo suena y refresca las reservas.
    if (conocidas.current && [...actuales].some((id) => !conocidas.current?.has(id))) {
      sonarAlerta();
      void cliente.invalidateQueries({ queryKey: ['viajes'] });
      void cliente.invalidateQueries({ queryKey: ['vuelos-de-hoy'] });
    }
    conocidas.current = actuales;
  }, [consulta.isSuccess, ids, cliente]);

  if (alertas.length === 0 || !esVistaOperativa(pathname)) return null;
  return (
    <section className={estilos.alertas} aria-label="Alertas de vuelos" role="alert">
      {falla && <p>No se pudo marcar la alerta. Intenta de nuevo.</p>}
      <ul>
        {alertas.map((alerta) => {
          const reservas = alerta.viaje_ids?.length ? alerta.viaje_ids : [alerta.viaje];
          const etiquetaAtender =
            reservas.length === 1
              ? `Marcar como atendida la alerta de la reserva ${reservas[0]}`
              : `Marcar como atendida la alerta de las reservas ${reservas.join(', ')}`;
          return (
            <li key={alerta.id}>
              <span>
                <strong>{TITULOS[alerta.tipo]}</strong> · {alerta.detalle}{' '}
                {reservas.length === 1 ? (
                  <Link to={`/reservas/${reservas[0]}`}>Ver reserva #{reservas[0]}</Link>
                ) : (
                  <span className={estilos.enlacesReservas}>
                    Ver reservas{' '}
                    {reservas.map((viajeId, indice) => (
                      <Fragment key={viajeId}>
                        {indice > 0 && (indice === reservas.length - 1 ? ' y ' : ', ')}
                        <Link to={`/reservas/${viajeId}`}>#{viajeId}</Link>
                      </Fragment>
                    ))}
                  </span>
                )}
              </span>
              <button
                type="button"
                disabled={atender.isPending}
                aria-label={etiquetaAtender}
                onClick={() => atender.mutate(alerta.id)}
              >
                Atendida
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
