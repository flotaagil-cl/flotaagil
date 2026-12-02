/**
 * CC-28 (HU-86): el cobro del viaje en la app. El precio lo calcula la tarifa (RN-21); el conductor no lo fija.
 * Según la política de la empresa puede cobrar exactamente eso (NINGUNO), ajustarlo con un motivo de la lista
 * (CON_MOTIVO, sobre el tope lo aprueba el despacho) o escribirlo libre (LIBRE). El servidor vuelve a validar.
 */

import { pesos } from '../hora';

export interface LineaCobro {
  tipo: string;
  concepto: string;
  monto: number;
  estado: string;
}

export interface RecargoConductor {
  id: number;
  nombre: string;
  tipo: 'FIJO' | 'PORCENTAJE' | 'POR_UNIDAD' | 'POR_MINUTO' | 'POR_KM' | 'COSTO_REAL' | string;
  valor: number;
}

export interface AjusteEnEspera {
  linea: number;
  monto: number;
  estado: 'PENDIENTE_APROBACION' | 'RECHAZADO' | string;
  motivo_resolucion: string | null;
  espera_hasta: string;
}

export interface Cobro {
  estado: 'ESTIMADA' | 'FIJA' | 'POR_CALCULAR';
  origen: string | null;
  nombre: string;
  fuente_km: string | null;
  por_calcular: string | null;
  /** El precio se fija al llegar, con los km del GPS («Calcular precio final»). */
  al_terminar: boolean;
  /** La tarifa en palabras mientras el precio no está fijo. */
  tarifa: string | null;
  total: number;
  cobro_esperado: number;
  lineas: LineaCobro[];
  ajuste_conductor: 'NINGUNO' | 'CON_MOTIVO' | 'LIBRE';
  tope_ajuste: number;
  motivos_ajuste: string[];
  recargos_conductor: RecargoConductor[];
  peajes: { modo: string; paga: string; requiere_comprobante: boolean } | null;
  ajuste_pendiente: AjusteEnEspera | null;
}

/** Recargo que agrega el conductor: con cantidad (por unidad o minuto) o con monto (costo real). */
export interface Extra {
  recargo: number;
  cantidad?: number;
  monto?: number;
}

export const ORIGENES: Record<string, string> = {
  PRECIO_FIJO: 'Precio por ruta',
  REGLA: 'Regla',
  GENERAL: 'Tarifa general',
  MANUAL: 'Precio acordado',
};

/** Los recargos que se ingresan con cantidad o monto; el resto es un monto fijo que se marca o no. */
export const conCantidad = (r: RecargoConductor) => r.tipo === 'POR_UNIDAD' || r.tipo === 'POR_MINUTO';
export const conMonto = (r: RecargoConductor) => r.tipo === 'COSTO_REAL';

export function montoDeExtra(recargo: RecargoConductor, extra: Extra): number {
  if (conMonto(recargo)) return extra.monto ?? 0;
  if (conCantidad(recargo)) return (extra.cantidad ?? 0) * recargo.valor;
  return recargo.tipo === 'FIJO' ? recargo.valor : 0;
}

/** Lo que corresponde cobrar con los recargos del conductor y los peajes de costo real (si los paga el pasajero). */
export function esperado(cobro: Cobro, extras: Extra[], peajes: number): number {
  const recargos = extras.reduce((suma, extra) => {
    const recargo = cobro.recargos_conductor.find((r) => r.id === extra.recargo);
    return suma + (recargo ? montoDeExtra(recargo, extra) : 0);
  }, 0);
  const peajesAlPasajero = cobro.peajes?.paga === 'PASAJERO' ? peajes : 0;
  return cobro.cobro_esperado + recargos + peajesAlPasajero;
}

/** Error del pago según la política, o null si se puede enviar. Sin tarifa fija («por calcular») no se valida. */
export function errorDelPago(cobro: Cobro, monto: number, debe: number, motivo: string): string | null {
  if (cobro.estado === 'POR_CALCULAR' || monto === debe) return null;
  if (cobro.ajuste_conductor === 'NINGUNO') return `El monto debe ser ${pesos(debe)}.`;
  if (cobro.ajuste_conductor === 'CON_MOTIVO' && !motivo) return 'Elige el motivo del cambio de monto.';
  return null;
}

/** Con motivo y sobre el tope, el despacho aprueba antes de finalizar (DC-98). */
export function requiereAprobacion(cobro: Cobro, monto: number, debe: number): boolean {
  return cobro.estado !== 'POR_CALCULAR' && cobro.ajuste_conductor === 'CON_MOTIVO' && Math.abs(monto - debe) > cobro.tope_ajuste;
}

/** Lo que agrega el cobro al pago que se envía al finalizar. */
export interface DatosCobro {
  motivo?: string;
  recargos?: Extra[];
  peajes_reales?: number;
  comprobante?: string;
}

export interface ServicioCobro {
  /** Fija el precio con el recorrido real; resuelve con el cobro nuevo o con el mensaje de error. */
  calcularPrecioFinal: () => Promise<Cobro | string | null>;
  /** Sube la foto y resuelve con su ruta, o lanza con el mensaje de error. */
  subirFoto: (archivo: File) => Promise<string>;
}

export interface EstadoCobro {
  debe: number;
  error: string | null;
  datos: DatosCobro;
  aprobacion: boolean;
}

export const entero = (texto: string) => {
  const limpio = texto.replace(/[.\s$]/g, '');
  return /^\d+$/.test(limpio) ? Number(limpio) : 0;
};

/** Total que corresponde, error del pago y lo que se envía. */
export function evaluarCobro(cobro: Cobro, monto: number | null, motivo: string, extras: Extra[], peajes: string, comprobante: string | null): EstadoCobro {
  const peajesReales = cobro.peajes?.modo === 'COSTO_REAL' ? entero(peajes) : 0;
  const debe = esperado(cobro, extras, peajesReales);
  // Con los km del GPS primero hay que calcular el precio final: hasta entonces no hay monto que comparar.
  let error: string | null = cobro.al_terminar ? 'Calcula el precio final antes de cobrar.' : null;
  if (!error && monto !== null) error = errorDelPago(cobro, monto, debe, motivo);
  if (!error && peajesReales > 0 && cobro.peajes?.requiere_comprobante && !comprobante) error = 'Agrega la foto del comprobante de los peajes.';
  const datos: DatosCobro = {};
  if (motivo) datos.motivo = motivo;
  if (extras.length) datos.recargos = extras;
  if (peajesReales > 0) datos.peajes_reales = peajesReales;
  if (comprobante) datos.comprobante = comprobante;
  return { debe, error, datos, aprobacion: monto !== null && requiereAprobacion(cobro, monto, debe) };
}

