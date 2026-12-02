/** /api/reportes/ falso, montado sobre el servidor de auth falso. Las demás rutas siguen al manejador anterior. */

import type { Respuesta, ServidorAuthFalso } from './servidorAuthFalso';

const COLUMNAS_LIQUIDACION = [
  { clave: 'dia', titulo: 'Día', tipo: 'fecha' },
  { clave: 'conductor', titulo: 'Conductor', tipo: 'texto' },
  { clave: 'viajes', titulo: 'Viajes', tipo: 'entero' },
  { clave: 'total', titulo: 'Total', tipo: 'pesos' },
  { clave: 'cierres_forzados', titulo: 'Cierres forzados', tipo: 'entero' },
];

export const LIQUIDACION = {
  columnas: COLUMNAS_LIQUIDACION,
  filas: [{ dia: '2026-07-15', conductor: 'Ana Conductora', viajes: 2, total: 13000, cierres_forzados: 1 }],
  totales: { conductor: 'Total', viajes: 2, total: 13000, cierres_forzados: 1 },
  count: 1,
  next: null,
  previous: null,
};

export const CANCELACIONES = {
  columnas: [
    { clave: 'origen', titulo: 'Origen', tipo: 'texto' },
    { clave: 'cantidad', titulo: 'Cancelaciones', tipo: 'entero' },
    { clave: 'tasa', titulo: 'Tasa sobre las reservas', tipo: 'porcentaje' },
  ],
  filas: [{ origen: 'Pasajero', cantidad: 2, tasa: 12.5 }],
  totales: { origen: 'Total, de 16 reservas', cantidad: 2, tasa: 12.5 },
  count: 1,
  next: null,
  previous: null,
};

/** CC-28 (HU-88): un viaje justo y uno cobrado de menos sin motivo. */
export const TRASLADOS = {
  columnas: [
    { clave: 'id', titulo: 'Reserva', tipo: 'entero' },
    { clave: 'ruta', titulo: 'Ruta', tipo: 'texto' },
    { clave: 'precio_desde', titulo: 'Precio desde', tipo: 'texto' },
    { clave: 'segun_tarifa', titulo: 'Según tarifa', tipo: 'pesos' },
    { clave: 'cobrado', titulo: 'Cobrado', tipo: 'pesos' },
    { clave: 'diferencia', titulo: 'Diferencia', tipo: 'pesos' },
  ],
  filas: [
    { id: 40, ruta: 'Aeropuerto → Providencia', precio_desde: 'Precio por ruta Aeropuerto → Providencia', segun_tarifa: 20000, cobrado: 20000, diferencia: 0 },
    { id: 41, ruta: 'Las Condes → Santiago', precio_desde: 'Regla general', segun_tarifa: 12000, cobrado: 10000, diferencia: -2000 },
  ],
  totales: { id: 2, segun_tarifa: 32000, cobrado: 30000, diferencia: -2000 },
  metricas: { cobrado: 30000, segun_tarifa: 32000, peajes: 1500, ajustes: 0, cobrado_de_menos: 2000 },
  count: 2,
  next: null,
  previous: null,
};

export class ServidorReportesFalso {
  /** Consultas recibidas: «tipo?parámetros». */
  consultas: string[] = [];
  descargas: string[] = [];
  /** Retiene las respuestas de los reportes hasta que se resuelva. */
  espera: Promise<void> = Promise.resolve();
  reportes: Record<string, unknown> = { liquidacion: LIQUIDACION, cancelaciones: CANCELACIONES, traslados: TRASLADOS };
  private programadas = new Map<string, Respuesta[]>();
  private readonly anterior: ServidorAuthFalso['api'];

  constructor(auth: ServidorAuthFalso) {
    this.anterior = auth.api;
    auth.api = (peticion, url) => this.atender(peticion, url);
  }

  siguiente(ruta: string, respuesta: Respuesta) {
    this.programadas.set(ruta, [...(this.programadas.get(ruta) ?? []), respuesta]);
  }

  private async atender(peticion: Request, url: URL): Promise<Respuesta> {
    if (!url.pathname.startsWith('/api/reportes/')) return this.anterior!(peticion, url);
    const programada = this.programadas.get(url.pathname)?.shift();
    if (programada) return programada;
    if (url.pathname === '/api/reportes/opciones/') {
      return { estado: 200, cuerpo: { conductores: [{ id: 3, nombre: 'Ana Conductora' }], convenios: [{ id: 9, nombre: 'Minera Norte' }] } };
    }
    const [, , , tipo, csv] = url.pathname.split('/');
    if (csv === 'csv' || tipo === 'excel') {
      this.descargas.push(`${tipo}?${url.searchParams}`);
      return { estado: 200, cuerpo: { csv: true } };
    }
    this.consultas.push(`${tipo}?${url.searchParams}`);
    await this.espera;
    const reporte = this.reportes[tipo];
    return reporte ? { estado: 200, cuerpo: reporte } : { estado: 200, cuerpo: { ...LIQUIDACION, filas: [], count: 0 } };
  }
}
