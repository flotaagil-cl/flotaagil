/** CC-28 (HU-84): errores de la API de tarifas en castellano (los 400 de DRF llegan por campo). */

import { MENSAJES } from '../api/errores';
import { erroresDelBackend, type ErroresFormulario } from '../api/erroresDrf';
import { detalleDe, ErrorApi } from '../api/resultado';

export function mensajeDeError(error: unknown, que = 'la tarifa'): string {
  if (!(error instanceof ErrorApi)) return MENSAJES.inesperado;
  const { estado } = error;
  if (estado === 0 || estado === 502 || estado === 503 || estado === 504) return MENSAJES.sin_conexion;
  if (estado === 404) return `No se encontró ${que}.`;
  if (estado === 403) return detalleDe(error) ?? 'No tienes permiso para esta acción de Tarifas.';
  if (estado === 401) return MENSAJES.sesion_terminada;
  if (estado >= 500) return MENSAJES.error_servidor;
  if (estado === 400) return erroresDelBackend(error.cuerpo, {}, []).generales.join(' ');
  return detalleDe(error) ?? MENSAJES.inesperado;
}

/** Errores de un formulario: los campos se llaman igual que en la API. */
export function erroresDeCampos(error: unknown, campos: readonly string[]): ErroresFormulario {
  if (error instanceof ErrorApi && error.estado === 400) {
    return erroresDelBackend(error.cuerpo, Object.fromEntries(campos.map((c) => [c, c])), campos);
  }
  return { campos: {}, generales: [mensajeDeError(error)] };
}
