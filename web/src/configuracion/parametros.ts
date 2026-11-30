/**
 * Parámetros, rangos, validaciones y estado del formulario de Configuración (DC-68 y CC-23/DC-75).
 */

import type { components } from '../api/esquema';
import { normalizarTelefono } from '../portal/telefono';

export type DatosConfiguracion = components['schemas']['ConfiguracionEmpresa'];
export type CampoNumerico = Exclude<keyof DatosConfiguracion, 'telefono_central' | 'whatsapp_central'>;

export interface DefinicionNumero {
  campo: CampoNumerico;
  etiqueta: string;
  min: number;
  max: number;
  defecto: number;
  ayuda: string;
}

export const MENSAJE_TELEFONO = 'Número en formato internacional, p. ej. +56912345678.';
const E164 = /^\+[1-9]\d{7,14}$/;
const CARACTERES_TELEFONO = /^[+\d\s()-]+$/;

export const NUMEROS_CONFIRMACION: DefinicionNumero[] = [
  {
    campo: 'confirmacion_antes_horas',
    etiqueta: 'Plazo para confirmar (horas antes de la recogida)',
    min: 1,
    max: 168,
    defecto: 24,
    ayuda: 'La reserva pública se confirma por correo hasta esas horas antes.',
  },
  {
    campo: 'confirmacion_plazo_corto_min',
    etiqueta: 'Plazo corto (minutos)',
    min: 10,
    max: 240,
    defecto: 60,
    ayuda: 'Si al pedir falta menos que el plazo anterior.',
  },
  {
    campo: 'cierre_no_confirmada_horas',
    etiqueta: 'Cierre de las «Sin confirmar» (horas tras la recogida)',
    min: 1,
    max: 48,
    defecto: 2,
    ayuda: 'Después se cierran solas.',
  },
];

export const NUMEROS_ANTISPAM: DefinicionNumero[] = [
  {
    campo: 'reserva_publica_max_ip_hora',
    etiqueta: 'Solicitudes por conexión (IP) y hora',
    min: 5,
    max: 500,
    defecto: 20,
    ayuda: 'Antispam del formulario público.',
  },
  {
    campo: 'reserva_publica_max_correo_hora',
    etiqueta: 'Solicitudes por correo y hora',
    min: 1,
    max: 50,
    defecto: 5,
    ayuda: 'Antispam del formulario público.',
  },
  {
    campo: 'reserva_publica_max_convenio_hora',
    etiqueta: 'Solicitudes por correo de convenio y hora',
    min: 1,
    max: 500,
    defecto: 50,
    ayuda: 'Para los correos autorizados de un convenio.',
  },
];

export const NUMEROS_CONVENIO: DefinicionNumero[] = [
  {
    campo: 'convenio_pase_max_fallos',
    etiqueta: 'Intentos fallidos antes del bloqueo',
    min: 3,
    max: 20,
    defecto: 5,
    ayuda: 'Claves erradas seguidas desde el portal antes de bloquear el correo.',
  },
  {
    campo: 'convenio_pase_bloqueo_min',
    etiqueta: 'Duración del bloqueo (minutos)',
    min: 5,
    max: 1440,
    defecto: 15,
    ayuda: 'Tiempo de espera tras superar los intentos fallidos.',
  },
  {
    campo: 'convenio_pase_vigencia_min',
    etiqueta: 'Vigencia del pase firmado (minutos)',
    min: 15,
    max: 720,
    defecto: 120,
    ayuda: 'Tiempo activo del pase de convenio antes de pedir la clave otra vez.',
  },
  {
    campo: 'convenio_max_personas',
    etiqueta: 'Máximo de personas por solicitud',
    min: 2,
    max: 30,
    defecto: 10,
    ayuda: 'Tope de personas en una solicitud con pase de convenio (vehículos separados).',
  },
];

export const TODOS_NUMEROS: DefinicionNumero[] = [
  ...NUMEROS_CONFIRMACION,
  ...NUMEROS_ANTISPAM,
  ...NUMEROS_CONVENIO,
];

export function inicializarFormulario(inicial: DatosConfiguracion): Record<string, string> {
  const estado: Record<string, string> = {
    telefono_central: String(inicial.telefono_central ?? ''),
    whatsapp_central: String(inicial.whatsapp_central ?? ''),
  };
  for (const { campo, defecto } of TODOS_NUMEROS) {
    estado[campo] = String(inicial[campo] ?? defecto);
  }
  return estado;
}

export function validarTelefonoOpcional(valor: string): string | null {
  const limpio = valor.trim();
  if (!limpio) return null;
  if (!CARACTERES_TELEFONO.test(limpio)) return MENSAJE_TELEFONO;
  const normalizado = normalizarTelefono(limpio);
  return E164.test(normalizado) ? null : MENSAJE_TELEFONO;
}

export function enteroValido(valor: string | undefined, min: number, max: number): number | null {
  const limpio = (valor ?? '').trim();
  if (!/^\d+$/.test(limpio)) return null;
  const numero = Number(limpio);
  return Number.isSafeInteger(numero) && numero >= min && numero <= max ? numero : null;
}

export function validarFormulario(datos: Record<string, string>): Record<string, string> {
  const errores: Record<string, string> = {};
  const errorTel = validarTelefonoOpcional(datos.telefono_central ?? '');
  if (errorTel) errores.telefono_central = errorTel;
  const errorWa = validarTelefonoOpcional(datos.whatsapp_central ?? '');
  if (errorWa) errores.whatsapp_central = errorWa;

  for (const { campo, min, max } of TODOS_NUMEROS) {
    if (enteroValido(datos[campo], min, max) === null) {
      errores[campo] = `Debe ser un número entero entre ${min} y ${max}.`;
    }
  }

  // DC-68: el plazo corto se usa cuando falta menos que el plazo normal, así que debe ser menor que él.
  const horas = enteroValido(datos.confirmacion_antes_horas, 1, 168);
  const corto = enteroValido(datos.confirmacion_plazo_corto_min, 10, 240);
  if (horas !== null && corto !== null && corto >= horas * 60) {
    errores.confirmacion_plazo_corto_min = `Debe ser menor que el plazo para confirmar (${horas} h = ${horas * 60} min).`;
  }
  return errores;
}

export function hayCambiosFormulario(inicial: DatosConfiguracion, datos: Record<string, string>): boolean {
  if ((datos.telefono_central ?? '').trim() !== String(inicial.telefono_central ?? '').trim()) return true;
  if ((datos.whatsapp_central ?? '').trim() !== String(inicial.whatsapp_central ?? '').trim()) return true;
  return TODOS_NUMEROS.some(({ campo, defecto }) => (datos[campo] ?? '').trim() !== String(inicial[campo] ?? defecto).trim());
}

export function construirCuerpoGuardar(datos: Record<string, string>): Partial<DatosConfiguracion> {
  return {
    telefono_central: (datos.telefono_central ?? '').trim(),
    whatsapp_central: (datos.whatsapp_central ?? '').trim(),
    ...Object.fromEntries(TODOS_NUMEROS.map(({ campo }) => [campo, Number((datos[campo] ?? '').trim())])),
  };
}
