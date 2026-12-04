/**
 * CC-28 (HU-84): API de Tarifas. Las lecturas muestran el borrador si existe y, si no, la vigente; toda escritura
 * va al borrador, que la primera edición crea copiando la vigente. Por eso cada cambio refresca todo `tarifas`
 * (resumen con el número de cambios, listas y revisión).
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '../api/esquema';
import { ErrorApi, resultado } from '../api/resultado';
import { useApi } from '../sesion/SesionProvider';

type S = components['schemas'];
export type ResumenTarifas = S['ResumenTarifas'];
export type Version = S['Version'];
export type Zona = S['Zona'];
export type Recargo = S['Recargo'];
export type PrecioFijo = S['PrecioFijo'];
export type Regla = S['Regla'];
export type Portico = S['Portico'];
export type TramoPeaje = S['TramoPeaje'];
export type FranjaPeaje = S['FranjaPeaje'];
export type Feriado = S['Feriado'];
export type PoliticaPeajes = S['PoliticaPeajes'];
export type PoliticaCobro = S['PoliticaCobro'];
export type Comuna = S['Comuna'];
export type Geocerca = S['GeocercaOpcion'];
export type Categoria = S['CategoriaVehiculo'];
export type Revision = S['Revision'];
export type Simulacion = S['SimularRequest'];
export type Cotizacion = S['Cotizacion'];
export type InformeExcel = S['InformeExcel'];
export type Formula = S['FormulaEnum'];

/** Una condición de regla o recargo: `{dato, operador, valor}` (las zonas por nombre, las comunas por código). */
export interface Condicion {
  dato: string;
  operador: string;
  valor: unknown;
}

export const CLAVE = ['tarifas'] as const;

/** Contenido del borrador con CRUD propio en `/api/tarifas/<recurso>/`. */
export interface Recursos {
  'precios-fijos': PrecioFijo;
  reglas: Regla;
  recargos: Recargo;
  zonas: Zona;
  porticos: Portico;
  'tramos-peaje': TramoPeaje;
  'franjas-peaje': FranjaPeaje;
  feriados: Feriado;
}
export type Recurso = keyof Recursos;

/** Respuestas sin cuerpo (204). */
async function sinCuerpo(llamada: Promise<{ response: Response; error?: unknown }>): Promise<void> {
  let respuesta: Awaited<typeof llamada>;
  try {
    respuesta = await llamada;
  } catch {
    throw new ErrorApi(0, null);
  }
  if (!respuesta.response.ok) throw new ErrorApi(respuesta.response.status, respuesta.error ?? null);
}

function useRefrescar() {
  const cliente = useQueryClient();
  return () => void cliente.invalidateQueries({ queryKey: CLAVE });
}

const VIGENCIA_CACHE_MS = 30_000;

export function useResumen() {
  const api = useApi();
  return useQuery({ queryKey: [...CLAVE, 'resumen'], queryFn: () => resultado(api.GET('/api/tarifas/')), staleTime: VIGENCIA_CACHE_MS });
}

export function useVersiones(activo: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: [...CLAVE, 'versiones'],
    queryFn: () => resultado(api.GET('/api/tarifas/versiones/')),
    enabled: activo,
    staleTime: VIGENCIA_CACHE_MS,
  });
}

export function useLista<R extends Recurso>(recurso: R) {
  const api = useApi();
  return useQuery({
    queryKey: [...CLAVE, recurso],
    // Las rutas son del mismo tipo; el esquema las tipa una por una.
    queryFn: () => resultado(api.GET(`/api/tarifas/${recurso}/` as '/api/tarifas/zonas/')) as unknown as Promise<Recursos[R][]>,
    staleTime: VIGENCIA_CACHE_MS,
  });
}

/** Crea (sin id) o edita (con id, PATCH) un elemento del borrador. */
export function useGuardar<R extends Recurso>(recurso: R) {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: ({ id, ...cuerpo }: Partial<Recursos[R]> & { id?: number }) =>
      (id === undefined
        ? resultado(api.POST(`/api/tarifas/${recurso}/` as '/api/tarifas/zonas/', { body: cuerpo as never }))
        : resultado(
            api.PATCH(`/api/tarifas/${recurso}/{id}/` as '/api/tarifas/zonas/{id}/', { params: { path: { id } }, body: cuerpo as never }),
          )) as unknown as Promise<Recursos[R]>,
    onSuccess: refrescar,
  });
}

export function useBorrar(recurso: Recurso) {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (id: number) => sinCuerpo(api.DELETE(`/api/tarifas/${recurso}/{id}/` as '/api/tarifas/zonas/{id}/', { params: { path: { id } } })),
    onSuccess: refrescar,
  });
}

export function useReordenar() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (ids: number[]) => resultado(api.POST('/api/tarifas/reglas/reordenar/', { body: { ids } })),
    onSuccess: refrescar,
  });
}

export function usePoliticaCobro() {
  const api = useApi();
  return useQuery({ queryKey: [...CLAVE, 'politica-cobro'], queryFn: () => resultado(api.GET('/api/tarifas/politica-cobro/')), staleTime: VIGENCIA_CACHE_MS });
}

export function usePoliticaPeajes() {
  const api = useApi();
  return useQuery({ queryKey: [...CLAVE, 'politica-peajes'], queryFn: () => resultado(api.GET('/api/tarifas/politica-peajes/')), staleTime: VIGENCIA_CACHE_MS });
}

export function useGuardarPoliticaCobro() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (cuerpo: Partial<PoliticaCobro>) => resultado(api.PATCH('/api/tarifas/politica-cobro/', { body: cuerpo })),
    onSuccess: refrescar,
  });
}

export function useGuardarPoliticaPeajes() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (cuerpo: Partial<PoliticaPeajes>) => resultado(api.PATCH('/api/tarifas/politica-peajes/', { body: cuerpo })),
    onSuccess: refrescar,
  });
}

export function useEditarBorrador() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (cuerpo: { usar_precios_fijos?: boolean; nota?: string }) => resultado(api.PATCH('/api/tarifas/borrador/', { body: cuerpo })),
    onSuccess: refrescar,
  });
}

export function useDescartarBorrador() {
  const api = useApi();
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: () => sinCuerpo(api.DELETE('/api/tarifas/borrador/')),
    onSuccess: async () => {
      // Quita el borrador y la revisión en caché antes de invalidar para evitar refetch 404 y avisos viejos.
      cliente.setQueryData<ResumenTarifas>([...CLAVE, 'resumen'], (prev) => (prev ? { ...prev, borrador: null } : prev));
      cliente.removeQueries({ queryKey: [...CLAVE, 'revision'] });
      await cliente.invalidateQueries({ queryKey: CLAVE });
    },
  });
}

export function useComunas() {
  const api = useApi();
  return useQuery({
    queryKey: [...CLAVE, 'comunas'],
    queryFn: () => resultado(api.GET('/api/tarifas/comunas/')),
    staleTime: Infinity,
  });
}

export function useGeocercas() {
  const api = useApi();
  return useQuery({ queryKey: [...CLAVE, 'geocercas'], queryFn: () => resultado(api.GET('/api/tarifas/geocercas/')), staleTime: VIGENCIA_CACHE_MS });
}

export function useCategorias() {
  const api = useApi();
  return useQuery({ queryKey: ['categorias-vehiculo'], queryFn: () => resultado(api.GET('/api/categorias-vehiculo/')), staleTime: VIGENCIA_CACHE_MS });
}

export function useRevision(activa: boolean) {
  const api = useApi();
  const resumen = useResumen();
  const hayBorrador = Boolean(resumen.data?.borrador);
  const consulta = useQuery({
    queryKey: [...CLAVE, 'revision'],
    queryFn: () => resultado(api.GET('/api/tarifas/validar/')),
    enabled: activa && hayBorrador,
    staleTime: VIGENCIA_CACHE_MS,
  });
  return hayBorrador ? consulta : { ...consulta, data: undefined };
}

/** DC-106: «Es intencional» para un aviso del borrador (se guarda por versión y en la auditoría). */
export function useAceptarAviso() {
  const api = useApi();
  const cliente = useQueryClient();
  return useMutation({
    mutationFn: (clave: string) => resultado(api.POST('/api/tarifas/avisos/aceptar/', { body: { clave } })),
    onSuccess: (revision) => cliente.setQueryData([...CLAVE, 'revision'], revision),
  });
}

/** DC-106: llena un borrador vacío con la tarifa típica de aeropuerto (sin tarifa publicada). */
export function usePlantillaAeropuerto() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({ mutationFn: () => resultado(api.POST('/api/tarifas/plantilla/')), onSuccess: refrescar });
}

export function useSimular() {
  const api = useApi();
  return useMutation({ mutationFn: (cuerpo: Simulacion) => resultado(api.POST('/api/tarifas/simular/', { body: cuerpo })) });
}

export function usePublicar() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: (cuerpo: { vigente_desde?: string | null; nota?: string }) => resultado(api.POST('/api/tarifas/publicar/', { body: cuerpo })),
    onSuccess: refrescar,
  });
}

export function useCancelarProgramada() {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({ mutationFn: () => resultado(api.POST('/api/tarifas/programada/cancelar/')), onSuccess: refrescar });
}

export type Importable = 'precios-fijos' | 'porticos';

/** Excel con errores por fila: sin `confirmar` solo trae el informe; con `confirmar`, guarda si no hay errores. */
export function useImportarExcel(recurso: Importable) {
  const api = useApi();
  const refrescar = useRefrescar();
  return useMutation({
    mutationFn: async ({ archivo, confirmar }: { archivo: File; confirmar: boolean }): Promise<InformeExcel> => {
      const formulario = () => {
        const datos = new FormData();
        datos.append('archivo', archivo);
        datos.append('confirmar', String(confirmar));
        return datos;
      };
      const llamada = api.POST(`/api/tarifas/${recurso}/importar/` as '/api/tarifas/precios-fijos/importar/', {
        // El esquema tipa el archivo como string (binary); el cuerpo real es multipart.
        body: { archivo: archivo as unknown as string, confirmar },
        bodySerializer: formulario,
      });
      // Un 400 también trae el informe con los errores por fila.
      const respuesta = await llamada.catch(() => {
        throw new ErrorApi(0, null);
      });
      if (respuesta.response.status === 400 && respuesta.error && typeof respuesta.error === 'object' && 'filas' in respuesta.error) {
        return respuesta.error as InformeExcel;
      }
      return resultado(Promise.resolve(respuesta));
    },
    onSuccess: (informe) => {
      if (informe.guardadas > 0) refrescar();
    },
  });
}

/** Descarga la planilla de precios fijos o pórticos del borrador (o la vigente). */
export function useExportarExcel(recurso: Importable) {
  const api = useApi();
  return useMutation({
    mutationFn: async () => {
      const archivo = await resultado(
        api.GET(`/api/tarifas/${recurso}/exportar/` as '/api/tarifas/precios-fijos/exportar/', { parseAs: 'blob' }),
      );
      const url = URL.createObjectURL(archivo as unknown as Blob);
      const enlace = document.createElement('a');
      enlace.href = url;
      enlace.download = `${recurso}.xlsx`;
      enlace.click();
      URL.revokeObjectURL(url);
    },
  });
}
