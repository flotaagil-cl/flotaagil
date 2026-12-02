/**
 * Formulario de reserva (crear y editar): valores, validación y armado del cuerpo para la API.
 *
 * - Teléfono: si el valor tiene exactamente 9 dígitos y empieza con 9 (separadores aparte), se completa a
 *   +569XXXXXXXX en el mismo campo, a la vista, antes de validar y enviar. Cualquier otro valor se exige en
 *   E.164, con la misma normalización y el mismo patrón que el backend.
 * - Horas: hora de pared de Santiago; una hora inexistente se rechaza y una repetida usa la ocurrencia
 *   elegida (por defecto la primera). A la API va el instante en UTC.
 * - Vuelo: solo con DESDE_AEROPUERTO. Con otro sentido no se valida ni se envía.
 * - Al editar se envían solo los campos modificados: así no se reemplaza el vuelo (y su ETA, HU-27) ni la
 *   hora si no se tocaron. Pasajero y canal no se editan (el PATCH no los acepta, PR-03).
 */

import { z } from 'zod';
import { aIso, campoDeInstante, instanteDeCampo, type ValorFechaHora } from '../hora/hora';
import type { CanalPanel, Sentido, ViajeCrear, ViajeDetalle, ViajeEditar } from './api';

type TipoVuelo = 'NACIONAL' | 'INTERNACIONAL';
type Coordenadas = { lat: number; lon: number };

export type Modo = 'crear' | 'editar';

export const CANALES_PANEL: CanalPanel[] = ['TELEFONO', 'WHATSAPP'];
export const SENTIDOS_FORMULARIO: Sentido[] = ['URBANO', 'HACIA_AEROPUERTO', 'DESDE_AEROPUERTO'];

/** Campos que muestra cada modo (para ubicar los errores 400 del backend). */
export const CAMPOS_DEL_MODO: Record<Modo, readonly string[]> = {
  crear: ['pasajero.nombre', 'pasajero.telefono', 'canal', 'sentido', 'origen_dir', 'destino_dir', 'recogida', 'vuelo.numero', 'vuelo.hora', 'vuelo_salida_numero', 'vuelo_salida_hora', 'vuelo_salida_tipo', 'km_estimados', 'minutos_estimados', 'categoria_pedida'],
  editar: ['sentido', 'origen_dir', 'destino_dir', 'recogida', 'vuelo.numero', 'vuelo.hora', 'vuelo_salida_numero', 'vuelo_salida_hora', 'vuelo_salida_tipo', 'km_estimados', 'minutos_estimados', 'categoria_pedida'],
};

const SIN_HORA: ValorFechaHora = { pared: '', ocurrencia: 'primera' };

export interface ValoresReserva {
  pasajero: { nombre: string; telefono: string };
  canal: 'TELEFONO' | 'WHATSAPP';
  sentido: Sentido;
  origen_dir: string;
  destino_dir: string;
  recogida: ValorFechaHora;
  vuelo: { numero: string; hora: ValorFechaHora };
  /** HU-69: número del vuelo de salida, opcional (solo HACIA_AEROPUERTO; no se monitorea). */
  vuelo_salida_numero: string;
  /** DC-70: hora y tipo del vuelo de salida, opcionales, como en el portal (HU-39). */
  vuelo_salida_hora: ValorFechaHora;
  vuelo_salida_tipo: TipoVuelo;
  /** HU-71: coordenadas de la sugerencia elegida (null si se escribió a mano: se geocodifica al guardar). */
  origen_coordenadas: Coordenadas | null;
  destino_coordenadas: Coordenadas | null;
  /** CC-28 (DC-89): km y minutos de la ruta según un mapa, y la categoría pedida ('' = «Todos»). */
  km_estimados: string;
  minutos_estimados: string;
  categoria_pedida: string;
}

export const VALORES_NUEVA: ValoresReserva = {
  pasajero: { nombre: '', telefono: '' },
  canal: 'TELEFONO',
  sentido: 'URBANO',
  origen_dir: '',
  destino_dir: '',
  recogida: SIN_HORA,
  vuelo: { numero: '', hora: SIN_HORA },
  vuelo_salida_numero: '',
  vuelo_salida_hora: SIN_HORA,
  // Como el portal: internacional por omisión.
  vuelo_salida_tipo: 'INTERNACIONAL',
  origen_coordenadas: null,
  destino_coordenadas: null,
  km_estimados: '',
  minutos_estimados: '',
  categoria_pedida: '',
};

export function valoresDeViaje(viaje: ViajeDetalle): ValoresReserva {
  return {
    // DC-50: el pasajero de una cuenta eliminada no tiene teléfono.
    pasajero: { nombre: viaje.pasajero.nombre, telefono: viaje.pasajero.telefono ?? '' },
    canal: viaje.canal === 'WHATSAPP' ? 'WHATSAPP' : 'TELEFONO',
    sentido: viaje.sentido ?? 'URBANO',
    origen_dir: viaje.origen.direccion,
    destino_dir: viaje.destino.direccion,
    recogida: campoDeInstante(viaje.recogida_en),
    vuelo: viaje.vuelo
      ? { numero: viaje.vuelo.numero, hora: campoDeInstante(viaje.vuelo.hora_programada) }
      : { numero: '', hora: SIN_HORA },
    vuelo_salida_numero: viaje.vuelo_salida_numero ?? '',
    vuelo_salida_hora: viaje.vuelo_salida_en ? campoDeInstante(viaje.vuelo_salida_en) : SIN_HORA,
    vuelo_salida_tipo: viaje.vuelo_salida_tipo || 'INTERNACIONAL',
    origen_coordenadas: null,
    destino_coordenadas: null,
    km_estimados: viaje.km_estimados ?? '',
    minutos_estimados: viaje.minutos_estimados === null || viaje.minutos_estimados === undefined ? '' : String(viaje.minutos_estimados),
    categoria_pedida: viaje.categoria_pedida ? String(viaje.categoria_pedida) : '',
  };
}

/** «12,5» o «12.5» → «12.5»; vacío → null. */
export function kmParaApi(texto: string): string | null {
  const limpio = texto.trim().replace(',', '.');
  return limpio === '' ? null : limpio;
}

/** «+56 9 1234-5678» → «+56912345678» (igual que normalizar_telefono del backend). */
export function normalizarTelefono(valor: string): string {
  return [...valor].filter((c) => /\d/.test(c) || c === '+').join('');
}

/** 9 dígitos que empiezan con 9 (un móvil chileno sin prefijo) → +569XXXXXXXX. Otro valor queda igual. */
export function completarTelefono(valor: string): string {
  const soloDigitos = valor.replace(/[\s\-().]/g, '');
  return /^9\d{8}$/.test(soloDigitos) ? `+56${soloDigitos}` : valor;
}

const E164 = /^\+[1-9]\d{7,14}$/;
const VUELO_IATA = /^[A-Z0-9]{2} ?\d{1,4}$/;

export function normalizarVuelo(numero: string): string {
  return numero.toUpperCase().split(/\s+/).filter(Boolean).join(' ');
}

const fechaHora = z.object({ pared: z.string(), ocurrencia: z.enum(['primera', 'segunda']) });

export function esquemaReserva(modo: Modo) {
  return z
    .object({
      pasajero: z.object({ nombre: z.string(), telefono: z.string() }),
      canal: z.enum(['TELEFONO', 'WHATSAPP']),
      sentido: z.enum(['URBANO', 'HACIA_AEROPUERTO', 'DESDE_AEROPUERTO']),
      origen_dir: z.string(),
      destino_dir: z.string(),
      recogida: fechaHora,
      vuelo: z.object({ numero: z.string(), hora: fechaHora }),
      vuelo_salida_numero: z.string(),
      vuelo_salida_hora: fechaHora,
      vuelo_salida_tipo: z.enum(['NACIONAL', 'INTERNACIONAL']),
      origen_coordenadas: z.object({ lat: z.number(), lon: z.number() }).nullable(),
      destino_coordenadas: z.object({ lat: z.number(), lon: z.number() }).nullable(),
      km_estimados: z.string(),
      minutos_estimados: z.string(),
      categoria_pedida: z.string(),
    })
    .superRefine((v, ctx) => {
      const error = (ruta: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path: ruta, message });
      if (modo === 'crear') {
        const nombre = v.pasajero.nombre.trim();
        if (!nombre) error(['pasajero', 'nombre'], 'Ingresa el nombre del pasajero.');
        else if (nombre.length > 80) error(['pasajero', 'nombre'], 'Máximo 80 caracteres.');
        if (!E164.test(normalizarTelefono(v.pasajero.telefono))) {
          error(['pasajero', 'telefono'], 'Teléfono en formato E.164, p. ej. +56912345678.');
        }
      }
      for (const [campo, nombre] of [['origen_dir', 'origen'], ['destino_dir', 'destino']] as const) {
        const valor = v[campo].trim();
        if (!valor) error([campo], `Ingresa la dirección de ${nombre}.`);
        else if (valor.length > 200) error([campo], 'Máximo 200 caracteres.');
      }
      const recogida = instanteDeCampo(v.recogida);
      if (!recogida.ok) error(['recogida'], v.recogida.pared ? recogida.mensaje : 'Ingresa la fecha y hora de recogida.');
      if (v.sentido === 'DESDE_AEROPUERTO') {
        const numero = normalizarVuelo(v.vuelo.numero);
        const conHora = v.vuelo.hora.pared !== '';
        if (numero && !VUELO_IATA.test(numero)) error(['vuelo', 'numero'], 'Número de vuelo IATA, p. ej. LA123 o H2 456.');
        if (!numero && conHora) error(['vuelo', 'numero'], 'Ingresa el número del vuelo.');
        if (numero && !conHora) error(['vuelo', 'hora'], 'Ingresa la hora programada de llegada.');
        if (conHora) {
          const hora = instanteDeCampo(v.vuelo.hora);
          if (!hora.ok) error(['vuelo', 'hora'], hora.mensaje);
        }
      }
      const km = v.km_estimados.trim().replace(',', '.');
      if (km && !/^\d{1,5}(\.\d)?$/.test(km)) error(['km_estimados'], 'Km con un decimal como máximo, p. ej. 18,5.');
      const minutos = v.minutos_estimados.trim();
      if (minutos && !(/^\d{1,4}$/.test(minutos) && Number(minutos) <= 1440)) error(['minutos_estimados'], 'Minutos enteros, hasta 1440.');
      if (v.sentido === 'HACIA_AEROPUERTO') {
        const salida = normalizarVuelo(v.vuelo_salida_numero);
        if (salida && !VUELO_IATA.test(salida)) error(['vuelo_salida_numero'], 'Número de vuelo IATA, p. ej. LA123 o H2 456.');
        if (v.vuelo_salida_hora.pared) {
          const hora = instanteDeCampo(v.vuelo_salida_hora);
          if (!hora.ok) error(['vuelo_salida_hora'], hora.mensaje);
        }
      }
    });
}

function instante(valor: ValorFechaHora): string {
  const resultado = instanteDeCampo(valor);
  if (!resultado.ok) throw new Error(resultado.mensaje); // ya validado por el esquema
  return aIso(resultado.instante);
}

function vueloDe(v: ValoresReserva): ViajeCrear['vuelo'] {
  const numero = normalizarVuelo(v.vuelo.numero);
  return numero ? { numero, hora_programada: instante(v.vuelo.hora) } : null;
}

export function cuerpoCrear(v: ValoresReserva): ViajeCrear {
  const cuerpo: ViajeCrear = {
    pasajero: { nombre: v.pasajero.nombre.trim(), telefono: normalizarTelefono(v.pasajero.telefono) },
    canal: v.canal,
    sentido: v.sentido,
    origen_dir: v.origen_dir.trim(),
    destino_dir: v.destino_dir.trim(),
    recogida_en: instante(v.recogida),
  };
  // HU-71: con las coordenadas de la sugerencia el backend no geocodifica.
  if (v.origen_coordenadas) cuerpo.origen_coordenadas = v.origen_coordenadas;
  if (v.destino_coordenadas) cuerpo.destino_coordenadas = v.destino_coordenadas;
  const vuelo = v.sentido === 'DESDE_AEROPUERTO' ? vueloDe(v) : null;
  if (vuelo) cuerpo.vuelo = vuelo;
  const salida = v.sentido === 'HACIA_AEROPUERTO' ? normalizarVuelo(v.vuelo_salida_numero) : '';
  if (salida) cuerpo.vuelo_salida_numero = salida;
  if (v.sentido === 'HACIA_AEROPUERTO' && v.vuelo_salida_hora.pared) {
    cuerpo.vuelo_salida_en = instante(v.vuelo_salida_hora);
    cuerpo.vuelo_salida_tipo = v.vuelo_salida_tipo;
  }
  // CC-28: solo si se ingresaron (sin km el precio de una regla por km queda «por calcular»).
  const km = kmParaApi(v.km_estimados);
  if (km) cuerpo.km_estimados = km;
  if (v.minutos_estimados.trim()) cuerpo.minutos_estimados = Number(v.minutos_estimados);
  if (v.categoria_pedida) cuerpo.categoria_pedida = Number(v.categoria_pedida);
  return cuerpo;
}

/**
 * Campos modificados según React Hook Form (`formState.dirtyFields`). Un objeto cambiado entero (la hora,
 * con Controller) puede venir como `true` o como objeto con sus partes en `true`.
 */
type Marca = boolean | { [parte: string]: Marca | undefined };

export interface Modificados {
  sentido?: Marca;
  origen_dir?: Marca;
  destino_dir?: Marca;
  recogida?: Marca;
  vuelo?: Marca;
  vuelo_salida_numero?: Marca;
  vuelo_salida_hora?: Marca;
  vuelo_salida_tipo?: Marca;
  km_estimados?: Marca;
  minutos_estimados?: Marca;
  categoria_pedida?: Marca;
}

function tocado(marca: Marca | undefined): boolean {
  if (typeof marca === 'object') return Object.values(marca).some(tocado);
  return marca === true;
}

export function cuerpoEditar(v: ValoresReserva, modificados: Modificados): ViajeEditar {
  const cuerpo: ViajeEditar = {};
  if (tocado(modificados.sentido)) cuerpo.sentido = v.sentido;
  if (tocado(modificados.origen_dir)) {
    cuerpo.origen_dir = v.origen_dir.trim();
    if (v.origen_coordenadas) cuerpo.origen_coordenadas = v.origen_coordenadas;
  }
  if (tocado(modificados.destino_dir)) {
    cuerpo.destino_dir = v.destino_dir.trim();
    if (v.destino_coordenadas) cuerpo.destino_coordenadas = v.destino_coordenadas;
  }
  if (tocado(modificados.recogida)) cuerpo.recogida_en = instante(v.recogida);
  // Con otro sentido el backend quita el vuelo solo; con DESDE_AEROPUERTO se envía si se tocó (vacío = quitarlo).
  if (v.sentido === 'DESDE_AEROPUERTO' && tocado(modificados.vuelo)) cuerpo.vuelo = vueloDe(v);
  // HU-69: igual con el número de salida (vacío = quitarlo); con otro sentido el backend lo quita solo.
  if (v.sentido === 'HACIA_AEROPUERTO' && tocado(modificados.vuelo_salida_numero)) cuerpo.vuelo_salida_numero = normalizarVuelo(v.vuelo_salida_numero) || null;
  // DC-70: la hora y el tipo van juntos; sin hora se quitan los dos.
  if (v.sentido === 'HACIA_AEROPUERTO' && (tocado(modificados.vuelo_salida_hora) || tocado(modificados.vuelo_salida_tipo))) {
    const conHora = Boolean(v.vuelo_salida_hora.pared);
    cuerpo.vuelo_salida_en = conHora ? instante(v.vuelo_salida_hora) : null;
    cuerpo.vuelo_salida_tipo = conHora ? v.vuelo_salida_tipo : null;
  }
  // CC-28: vacío = quitarlos.
  if (tocado(modificados.km_estimados)) cuerpo.km_estimados = kmParaApi(v.km_estimados);
  if (tocado(modificados.minutos_estimados)) cuerpo.minutos_estimados = v.minutos_estimados.trim() ? Number(v.minutos_estimados) : null;
  if (tocado(modificados.categoria_pedida)) cuerpo.categoria_pedida = v.categoria_pedida ? Number(v.categoria_pedida) : null;
  return cuerpo;
}
