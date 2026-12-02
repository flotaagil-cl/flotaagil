/** CC-28 (HU-84): nombres en castellano y frases de reglas, condiciones y recargos (precios siempre como $20.000). */

import { escribirPared, formatearFecha, formatearFechaHora, formatearPared, hoy, paredDe } from '../hora/hora';
import type { Condicion, Formula, Recargo, Regla } from './api';

const formatoPesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

export function pesos(monto: number | null | undefined): string {
  return monto === null || monto === undefined ? '—' : formatoPesos.format(monto);
}

export const FORMULAS: { valor: Formula; texto: string; ayuda: string }[] = [
  { valor: 'FIJO', texto: 'Monto fijo', ayuda: 'Un monto cerrado por viaje.' },
  { valor: 'KM', texto: 'Por kilómetro', ayuda: 'Banderazo más un valor por km.' },
  { valor: 'TIEMPO', texto: 'Por minuto', ayuda: 'Banderazo más un valor por minuto.' },
  { valor: 'KM_TIEMPO', texto: 'Por km y minuto', ayuda: 'Banderazo, más km y minutos.' },
  { valor: 'TRAMOS', texto: 'Por tramos de km', ayuda: 'Un valor por km distinto en cada tramo.' },
  { valor: 'TABLA', texto: 'Tabla de rutas', ayuda: 'Un precio por cada par de comunas o zonas.' },
  { valor: 'HEREDADA', texto: 'Lo que corresponda, más o menos un %', ayuda: 'Lo que correspondería sin esta regla, más o menos un porcentaje.' },
  { valor: 'POR_HORA', texto: 'Por hora', ayuda: 'Para servicios por hora (sin pantalla de reserva en esta versión).' },
];

export function nombreFormula(formula: Formula): string {
  return FORMULAS.find((f) => f.valor === formula)?.texto ?? formula;
}

export interface Dato {
  valor: string;
  texto: string;
  operadores: string[];
  /** Cómo se ingresa el valor. */
  tipo: 'comuna' | 'zona' | 'numero' | 'dias' | 'horas' | 'sino' | 'fechas' | 'canal' | 'categoria' | 'convenio' | 'tipo_reserva';
}

const NUMERICOS = ['igual', 'mayor', 'mayor_igual', 'menor', 'menor_igual', 'entre'];
const LUGAR = ['es', 'no_es', 'en', 'no_en'];

export const DATOS: Dato[] = [
  { valor: 'origen_zona', texto: 'Zona de origen', operadores: LUGAR, tipo: 'zona' },
  { valor: 'destino_zona', texto: 'Zona de destino', operadores: LUGAR, tipo: 'zona' },
  { valor: 'origen_comuna', texto: 'Comuna de origen', operadores: LUGAR, tipo: 'comuna' },
  { valor: 'destino_comuna', texto: 'Comuna de destino', operadores: LUGAR, tipo: 'comuna' },
  { valor: 'horario', texto: 'Horario', operadores: ['entre'], tipo: 'horas' },
  { valor: 'dia_semana', texto: 'Día de la semana', operadores: ['en', 'no_en'], tipo: 'dias' },
  { valor: 'feriado', texto: 'Feriado', operadores: ['es'], tipo: 'sino' },
  { valor: 'fecha', texto: 'Fechas', operadores: ['entre'], tipo: 'fechas' },
  { valor: 'distancia_km', texto: 'Distancia (km)', operadores: NUMERICOS, tipo: 'numero' },
  { valor: 'pasajeros', texto: 'Pasajeros', operadores: NUMERICOS, tipo: 'numero' },
  { valor: 'maletas', texto: 'Maletas', operadores: NUMERICOS, tipo: 'numero' },
  { valor: 'canal', texto: 'Canal de la reserva', operadores: LUGAR, tipo: 'canal' },
  { valor: 'categoria', texto: 'Categoría de vehículo', operadores: LUGAR, tipo: 'categoria' },
  { valor: 'convenio', texto: 'Convenio', operadores: ['existe'], tipo: 'convenio' },
];

export const OPERADORES: Record<string, string> = {
  es: 'es',
  no_es: 'no es',
  en: 'está en',
  no_en: 'no está en',
  igual: 'es igual a',
  mayor: 'es mayor que',
  mayor_igual: 'es al menos',
  menor: 'es menor que',
  menor_igual: 'es a lo más',
  entre: 'entre',
  existe: 'tiene',
};

export const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const DIAS_CORTOS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

export const CANALES: { valor: string; texto: string }[] = [
  { valor: 'TELEFONO', texto: 'Teléfono' },
  { valor: 'WHATSAPP', texto: 'WhatsApp' },
  { valor: 'CONVENIO', texto: 'Convenio' },
  { valor: 'WEB', texto: 'Portal web' },
  { valor: 'CONTINGENCIA', texto: 'Contingencia' },
];

export interface Nombres {
  comunas?: Map<string, string>;
  categorias?: Map<number, string>;
}

/** Minúsculas sin tildes ni diacríticos (p. ej. "nunoa" calza con "Ñuñoa"). */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function lista(valor: unknown): unknown[] {
  return Array.isArray(valor) ? valor : [valor];
}

function vacio(valor: unknown): boolean {
  return valor === '' || valor === null || valor === undefined || (Array.isArray(valor) && !valor.length);
}

function valorEnTexto(dato: Dato | undefined, valor: unknown, nombres: Nombres): string {
  if (!dato) return String(valor);
  if (dato.tipo !== 'sino' && dato.tipo !== 'convenio' && vacio(valor)) return '…';
  const unir = (textos: string[]) => (textos.length > 1 ? `${textos.slice(0, -1).join(', ')} o ${textos.at(-1)}` : (textos[0] ?? ''));
  switch (dato.tipo) {
    case 'comuna':
      return unir(lista(valor).map((v) => nombres.comunas?.get(String(v)) ?? String(v)));
    case 'zona':
      return unir(lista(valor).map(String));
    case 'categoria':
      return unir(lista(valor).map((v) => nombres.categorias?.get(Number(v)) ?? `categoría ${String(v)}`));
    case 'canal':
      return unir(lista(valor).map((v) => CANALES.find((c) => c.valor === v)?.texto ?? String(v)));
    case 'dias':
      return unir(lista(valor).map((v) => DIAS_CORTOS[Number(v)] ?? String(v)));
    case 'horas':
    case 'fechas':
    case 'numero':
      return Array.isArray(valor) ? `${String(valor[0] || '…')} y ${String(valor[1] || '…')}` : String(valor);
    case 'sino':
    case 'convenio':
      return valor ? 'sí' : 'no';
    default:
      return String(valor);
  }
}

/** «Zona de origen es Aeropuerto», «Horario entre 22:00 y 06:00». */
export function condicionEnTexto(condicion: Condicion, nombres: Nombres = {}): string {
  const dato = DATOS.find((d) => d.valor === condicion.dato);
  if (condicion.dato === 'feriado') return condicion.valor ? 'Feriado' : 'No es feriado';
  if (condicion.dato === 'convenio') return condicion.valor ? 'Con convenio' : 'Sin convenio';
  return `${dato?.texto ?? condicion.dato} ${OPERADORES[condicion.operador] ?? condicion.operador} ${valorEnTexto(dato, condicion.valor, nombres)}`;
}

export function condiciones(valor: unknown): Condicion[] {
  return Array.isArray(valor) ? (valor as Condicion[]) : [];
}

type Parametros = Record<string, unknown>;

function num(p: Parametros, clave: string): number {
  const valor = p[clave];
  return typeof valor === 'number' ? valor : 0;
}

/** La línea «Cobra: …» de una regla. */
export function cobraEnTexto(regla: Pick<Regla, 'formula' | 'parametros' | 'minimo' | 'maximo'>): string {
  const p = (regla.parametros ?? {}) as Parametros;
  let texto: string;
  switch (regla.formula) {
    case 'FIJO':
      texto = pesos(num(p, 'precio'));
      break;
    case 'KM':
      texto = `${pesos(num(p, 'banderazo'))} + ${pesos(num(p, 'por_km'))} por km`;
      break;
    case 'TIEMPO':
      texto = `${pesos(num(p, 'banderazo'))} + ${pesos(num(p, 'por_minuto'))} por minuto`;
      break;
    case 'KM_TIEMPO':
      texto = `${pesos(num(p, 'banderazo'))} + ${pesos(num(p, 'por_km'))} por km + ${pesos(num(p, 'por_minuto'))} por minuto`;
      break;
    case 'TRAMOS': {
      const tramos = Array.isArray(p.tramos) ? p.tramos.length : 0;
      texto = `${pesos(num(p, 'banderazo'))} + valor por km en ${tramos} ${tramos === 1 ? 'tramo' : 'tramos'}`;
      break;
    }
    case 'TABLA': {
      const filas = Array.isArray(p.filas) ? p.filas.length : 0;
      texto = `tabla con ${filas} ${filas === 1 ? 'ruta' : 'rutas'}`;
      break;
    }
    case 'HEREDADA': {
      const porcentaje = num(p, 'porcentaje');
      texto = `${porcentaje > 0 ? '+' : ''}${porcentaje} % sobre lo que correspondería`;
      break;
    }
    case 'POR_HORA':
      texto = `${pesos(num(p, 'por_hora'))} por hora`;
      break;
    default:
      texto = regla.formula;
  }
  const limites = [regla.minimo ? `mínimo ${pesos(regla.minimo)}` : null, regla.maximo ? `máximo ${pesos(regla.maximo)}` : null].filter(Boolean);
  return limites.length ? `${texto} (${limites.join(', ')})` : texto;
}

/** Un ejemplo calculado en el navegador para «Así queda» (10 km y 20 minutos). No reemplaza al simulador. */
export function ejemploDeRegla(regla: Pick<Regla, 'formula' | 'parametros' | 'minimo' | 'maximo' | 'redondeo'>, km = 10, minutos = 20): number | null {
  const p = (regla.parametros ?? {}) as Parametros;
  let base: number;
  switch (regla.formula) {
    case 'FIJO':
      base = num(p, 'precio');
      break;
    case 'KM':
      base = num(p, 'banderazo') + Math.round(num(p, 'por_km') * km);
      break;
    case 'TIEMPO':
      base = num(p, 'banderazo') + num(p, 'por_minuto') * minutos;
      break;
    case 'KM_TIEMPO':
      base = num(p, 'banderazo') + Math.round(num(p, 'por_km') * km) + num(p, 'por_minuto') * minutos;
      break;
    case 'TRAMOS': {
      base = num(p, 'banderazo');
      const tramos = Array.isArray(p.tramos) ? (p.tramos as { desde_km: number; hasta_km: number | null; por_km: number }[]) : [];
      for (const tramo of tramos) {
        const hasta = tramo.hasta_km ?? Infinity;
        const enTramo = Math.max(0, Math.min(km, hasta) - tramo.desde_km);
        base += Math.round(enTramo * tramo.por_km);
      }
      break;
    }
    default:
      return null;
  }
  if (regla.minimo) base = Math.max(base, regla.minimo);
  if (regla.maximo) base = Math.min(base, regla.maximo);
  if (regla.redondeo) base = Math.ceil(base / regla.redondeo) * regla.redondeo;
  return base;
}

export const TIPOS_RECARGO: { valor: Recargo['tipo']; texto: string }[] = [
  { valor: 'FIJO', texto: 'Monto fijo' },
  { valor: 'PORCENTAJE', texto: 'Porcentaje del precio base' },
  { valor: 'POR_UNIDAD', texto: 'Por unidad (maletas o pasajeros)' },
  { valor: 'POR_MINUTO', texto: 'Por minuto' },
  { valor: 'POR_KM', texto: 'Por km' },
  { valor: 'COSTO_REAL', texto: 'Costo real' },
];

export const QUIEN_APLICA: { valor: Recargo['aplica']; texto: string }[] = [
  { valor: 'AUTOMATICO', texto: 'Automático' },
  { valor: 'DESPACHO', texto: 'Despacho' },
  { valor: 'PASAJERO', texto: 'Pasajero' },
  { valor: 'CONDUCTOR', texto: 'Conductor' },
];

/** «$3.000», «10 %», «$1.000 por maleta (incluye 2)», «Costo real». */
export function valorRecargo(recargo: Pick<Recargo, 'tipo' | 'valor' | 'unidad' | 'cantidad_incluida' | 'tope'>): string {
  const valor = recargo.valor ?? 0;
  let texto: string;
  switch (recargo.tipo) {
    case 'PORCENTAJE':
      texto = `${valor} %`;
      break;
    case 'POR_UNIDAD': {
      const unidad = recargo.unidad === 'PASAJEROS' ? 'pasajero' : 'maleta';
      texto = `${pesos(valor)} por ${unidad}${recargo.cantidad_incluida ? ` (incluye ${recargo.cantidad_incluida})` : ''}`;
      break;
    }
    case 'POR_MINUTO':
      texto = `${pesos(valor)} por minuto`;
      break;
    case 'POR_KM':
      texto = `${pesos(valor)} por km`;
      break;
    case 'COSTO_REAL':
      texto = 'Costo real';
      break;
    default:
      texto = pesos(valor);
  }
  return recargo.tope ? `${texto}, tope ${pesos(recargo.tope)}` : texto;
}

/** «04-04-2026» en Santiago, a partir de un instante de la API. */
export function fechaCorta(iso: string | null | undefined): string {
  return iso ? formatearPared(escribirPared(paredDe(Date.parse(iso)))).slice(0, 10) : '—';
}

/** «sáb 04-04-2026 23:30» en Santiago. */
export function fechaHora(iso: string | null | undefined): string {
  return iso ? formatearFechaHora(iso) : '—';
}

/** «20.000» o «$20.000» → 20000; null si no es un monto entero. */
export function leerMonto(texto: string): number | null {
  const limpio = texto.replace(/[$.\s]/g, '');
  return /^\d+$/.test(limpio) ? Number(limpio) : null;
}

/** «Ajustar todos»: sube o baja un porcentaje, con redondeo hacia arriba, y lo aplica al borrador. */
export function ajustar(precio: number, porcentaje: number, subir: boolean, redondeo: number): number {
  const factor = subir ? 100 + porcentaje : 100 - porcentaje;
  const nuevo = Math.round((precio * factor) / 100);
  return redondeo > 0 ? Math.ceil(nuevo / redondeo) * redondeo : nuevo;
}

export function estadoRegla(regla: Pick<Regla, 'activa' | 'vigente_desde' | 'vigente_hasta'>, hoyEnSantiago = hoy()) {
  if (!regla.activa) return { texto: 'Desactivada', tono: 'neutra' as const };
  if (regla.vigente_hasta && regla.vigente_hasta < hoyEnSantiago) return { texto: 'Vencida', tono: 'neutra' as const };
  if (regla.vigente_desde && regla.vigente_desde > hoyEnSantiago) {
    const hasta = regla.vigente_hasta ? ` al ${formatearFecha(regla.vigente_hasta)}` : '';
    return { texto: `Programada del ${formatearFecha(regla.vigente_desde)}${hasta}`, tono: 'revision' as const };
  }
  return { texto: regla.vigente_hasta ? `Activa hasta el ${formatearFecha(regla.vigente_hasta)}` : 'Activa', tono: 'ok' as const };
}

/** Valor inicial al cambiar de dato u operador. */
export function valorInicial(dato: Dato | undefined, operador: string): unknown {
  if (!dato) return '';
  if (dato.tipo === 'sino' || dato.tipo === 'convenio') return true;
  if (dato.tipo === 'horas') return ['22:00', '06:00'];
  if (dato.tipo === 'fechas') return ['', ''];
  if (dato.tipo === 'dias') return [5, 6];
  if (dato.tipo === 'numero') return operador === 'entre' ? [0, 0] : 0;
  return operador === 'en' || operador === 'no_en' ? [] : '';
}
