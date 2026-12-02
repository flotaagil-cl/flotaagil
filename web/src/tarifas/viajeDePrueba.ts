/**
 * Pulido de Tarifas: «Probar este viaje». Arma un viaje de ejemplo que cumple las condiciones de una regla (o
 * que recorre una ruta) para llenar el simulador. Lo que la regla no pide queda con valores típicos.
 */

import { hoy, sumarDias, type ValorFechaHora } from '../hora/hora';
import type { Condicion, PrecioFijo, Regla } from './api';
import { condiciones } from './textos';

/** «z:Aeropuerto» o «c:13123», como el simulador. */
export type Lugar = string;

export interface Prueba {
  /** Cambia en cada pedido, para volver a probar el mismo viaje. */
  clave: number;
  texto: string;
  origen?: Lugar;
  destino?: Lugar;
  km?: string;
  minutos?: string;
  pasajeros?: string;
  maletas?: string;
  categoria?: string;
  fecha?: ValorFechaHora;
}

const primero = (valor: unknown): string | undefined => (Array.isArray(valor) ? (valor[0] as string | undefined) : (valor as string | undefined));

function lugarDe(lista: Condicion[], extremo: 'origen' | 'destino'): Lugar | undefined {
  const zona = lista.find((c) => c.dato === `${extremo}_zona` && (c.operador === 'es' || c.operador === 'en'));
  if (zona && primero(zona.valor)) return `z:${primero(zona.valor)}`;
  const comuna = lista.find((c) => c.dato === `${extremo}_comuna` && (c.operador === 'es' || c.operador === 'en'));
  if (comuna && primero(comuna.valor)) return `c:${primero(comuna.valor)}`;
  return undefined;
}

/** Lunes = 0 … domingo = 6, como las condiciones. */
function diaDeSemana(fecha: string): number {
  return (new Date(`${fecha}T12:00:00Z`).getUTCDay() + 6) % 7;
}

function numeroQueCumple(c: Condicion | undefined, tipico: number): number {
  if (!c) return tipico;
  const valor = Number(Array.isArray(c.valor) ? c.valor[0] : c.valor);
  if (Number.isNaN(valor)) return tipico;
  if (c.operador === 'mayor') return valor + 1;
  if (c.operador === 'menor') return Math.max(valor - 1, 0);
  if (c.operador === 'entre' && Array.isArray(c.valor)) return Number(c.valor[0]);
  return valor;
}

export function viajeDeRegla(regla: Regla, clave: number): Prueba {
  const lista = condiciones(regla.condiciones);
  const buscar = (dato: string) => lista.find((c) => c.dato === dato);

  // Día: el próximo que cumpla «día de la semana» (o mañana); hora: la de inicio del horario (o las 10:00).
  const dias = buscar('dia_semana');
  const permitidos = dias && Array.isArray(dias.valor) ? (dias.valor as number[]).map(Number) : null;
  let fecha = sumarDias(hoy(), 1);
  for (let i = 0; i < 7 && permitidos; i += 1) {
    const cumple = permitidos.includes(diaDeSemana(fecha));
    if (dias!.operador === 'no_en' ? !cumple : cumple) break;
    fecha = sumarDias(fecha, 1);
  }
  const horario = buscar('horario');
  const hora = horario && Array.isArray(horario.valor) ? String(horario.valor[0]) : '10:00';
  const fechas = buscar('fecha');
  if (fechas && Array.isArray(fechas.valor) && fechas.valor[0]) fecha = String(fechas.valor[0]);

  const km = numeroQueCumple(buscar('distancia_km'), 15);
  const categoria = buscar('categoria');
  return {
    clave,
    texto: `Viaje que cumple «${regla.es_general ? 'Regla general' : regla.nombre}»`,
    origen: lugarDe(lista, 'origen'),
    destino: lugarDe(lista, 'destino'),
    km: String(km),
    minutos: String(Math.max(Math.round(km * 1.6), 10)),
    pasajeros: String(Math.max(numeroQueCumple(buscar('pasajeros'), 1), 1)),
    maletas: String(numeroQueCumple(buscar('maletas'), 0)),
    categoria: categoria ? String(primero(categoria.valor) ?? '') : undefined,
    fecha: { pared: `${fecha}T${hora}`, ocurrencia: 'primera' },
  };
}

export function viajeDeRuta(precio: PrecioFijo, zonas: Map<number, string>, clave: number): Prueba {
  return {
    clave,
    texto: `${precio.origen_nombre} → ${precio.destino_nombre}`,
    origen: precio.origen_zona ? `z:${zonas.get(precio.origen_zona) ?? ''}` : `c:${precio.origen_comuna ?? ''}`,
    destino: precio.destino_zona ? `z:${zonas.get(precio.destino_zona) ?? ''}` : `c:${precio.destino_comuna ?? ''}`,
    categoria: precio.categoria ? String(precio.categoria) : undefined,
  };
}
