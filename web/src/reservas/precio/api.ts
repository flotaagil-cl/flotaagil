/** CC-28 (HU-85): el precio de una reserva en el panel, el precio manual y los ajustes de los conductores. */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
