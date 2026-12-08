import { useQuery } from '@tanstack/react-query';
import { resultado } from '../api/resultado';
import { useApi } from '../sesion/SesionProvider';

export const CLAVE_INDICADORES = ['indicadores'] as const;
// Perder la señal no genera ningún aviso (es que no llegan posiciones), y tampoco el cambio de día.
const REVISION_MS = 15_000;

export function useIndicadores(habilitado = true) {
  const api = useApi();
  return useQuery({
    queryKey: CLAVE_INDICADORES,
    queryFn: () => resultado(api.GET('/api/indicadores/')),
    refetchInterval: REVISION_MS,
    enabled: habilitado,
  });
}
