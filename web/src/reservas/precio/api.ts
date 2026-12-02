/** CC-28 (HU-85): el precio de una reserva en el panel, el precio manual y los ajustes de los conductores. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { components } from '../../api/esquema';
import { resultado } from '../../api/resultado';
import { useApi } from '../../sesion/SesionProvider';
import { claves } from '../api';

export type CotizacionViaje = components['schemas']['CotizacionViaje'];
export type LineaCobro = components['schemas']['LineaCobro'];
export type AjustePendiente = components['schemas']['AjustePendiente'];

const AJUSTES = ['ajustes-pendientes'] as const;

export function useCotizacion(viaje: number) {
  const api = useApi();
  return useQuery({
    queryKey: [...claves.detalle(viaje), 'cotizacion'],
    queryFn: () => resultado(api.GET('/api/viajes/{id}/cotizacion/', { params: { path: { id: viaje } } })),
  });
}

/** El precio cambia el detalle, la lista (tarifa y «por calcular») y la bandeja. */
function useRefrescar() {
  const cliente = useQueryClient();
  return () => {
    void cliente.invalidateQueries({ queryKey: AJUSTES });
    void cliente.invalidateQueries({ queryKey: claves.todo });
  };
}

export function usePrecioManual(viaje: number) {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (cuerpo: { monto: number; motivo: string }) =>
      resultado(api.POST('/api/viajes/{id}/precio-manual/', { params: { path: { id: viaje } }, body: cuerpo })),
    onSuccess: refrescar,
  });
}

export function useResolverAjuste(viaje: number) {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: ({ linea, aprobar, motivo }: { linea: number; aprobar: boolean; motivo?: string }) =>
      resultado(
        api.POST('/api/viajes/{id}/ajustes/{linea}/', {
          params: { path: { id: viaje, linea } },
          body: { aprobar, ...(motivo ? { motivo } : {}) },
        }),
      ),
    onSuccess: refrescar,
  });
}

export type PrecioEstimado = components['schemas']['RespuestaPrecioEstimado'];
export type PedidoPrecioEstimado = components['schemas']['PrecioEstimadoRequest'];

/**
 * Pulido de Tarifas: el precio en vivo del formulario de reserva (con la tarifa vigente, sin guardar). Espera a que
 * se deje de escribir (400 ms) y mantiene el último resultado mientras calcula el siguiente.
 */
export function usePrecioEnVivo(pedido: PedidoPrecioEstimado | null) {
  const api = useApi();
  const clave = pedido ? JSON.stringify(pedido) : null;
  const [estable, setEstable] = useState<string | null>(clave);
  useEffect(() => {
    const espera = setTimeout(() => setEstable(clave), 400);
    return () => clearTimeout(espera);
  }, [clave]);
  return useQuery({
    queryKey: ['precio-estimado', estable],
    queryFn: () => resultado(api.POST('/api/tarifas/precio-estimado/', { body: JSON.parse(estable!) as PedidoPrecioEstimado })),
    enabled: estable !== null,
    placeholderData: (anterior) => anterior,
    retry: false,
  });
}

export function useAjustesPendientes(activo = true) {
  const api = useApi();
  return useQuery({
    queryKey: AJUSTES,
    queryFn: () => resultado(api.GET('/api/ajustes-pendientes/')),
    enabled: activo,
    refetchInterval: 30_000,
  });
}

/** Abre la foto del comprobante en otra pestaña (la API exige la sesión, así que se descarga primero). */
export function useVerComprobante(viaje: number) {
  const api = useApi();
  return useMutation({
    mutationFn: async (linea: number) => {
      const archivo = await resultado(
        api.GET('/api/viajes/{id}/lineas/{linea}/comprobante/', { params: { path: { id: viaje, linea } }, parseAs: 'blob' }),
      );
      const url = URL.createObjectURL(archivo as unknown as Blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  });
}
