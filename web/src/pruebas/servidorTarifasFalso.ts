/**
 * /api/tarifas/ falso (CC-28, HU-84), montado sobre el servidor de auth falso. Guarda el borrador en memoria:
 * listas por recurso con CRUD, políticas, revisión, simulador y publicación. `siguiente` programa la próxima
 * respuesta de una ruta (por ejemplo, un 400 de DRF). Datos sintéticos.
 */

import type {
  Comuna,
  Cotizacion,
  PoliticaCobro,
  PoliticaPeajes,
  PrecioFijo,
  Recargo,
  Regla,
  ResumenTarifas,
  Revision,
  Version,
  Zona,
} from '../tarifas/api';
import type { Respuesta, ServidorAuthFalso } from './servidorAuthFalso';

export const COMUNAS: Comuna[] = [
  { codigo: '13123', nombre: 'Providencia', region: 'Metropolitana' },
  { codigo: '13101', nombre: 'Santiago', region: 'Metropolitana' },
  { codigo: '13114', nombre: 'Las Condes', region: 'Metropolitana' },
];

export const ZONA_AEROPUERTO: Zona = { id: 1, nombre: 'Aeropuerto', tipo: 'AREA', comunas: [], geocerca: 9 };

export const PRECIO_PROVIDENCIA: PrecioFijo = {
  id: 11,
  origen_comuna: null,
  origen_zona: 1,
  origen_nombre: 'Aeropuerto',
  destino_comuna: '13123',
  destino_zona: null,
  destino_nombre: 'Providencia',
  precio: 20000,
  ambos_sentidos: true,
  categoria: null,
  recargos: [],
};

export const REGLA_NOCTURNA: Regla = {
  id: 21,
  orden: 1,
  nombre: 'Nocturna',
  nombre_publico: 'Tarifa nocturna',
  activa: true,
  pasa_sobre_precios_fijos: false,
  es_general: false,
  vigente_desde: null,
  vigente_hasta: null,
  condiciones: [{ dato: 'horario', operador: 'entre', valor: ['22:00', '06:00'] }],
  formula: 'KM_TIEMPO',
  parametros: { banderazo: 2000, por_km: 800, por_minuto: 150 },
  minimo: 7000,
  maximo: null,
  redondeo: null,
  descuento_tipo: null,
  descuento_valor: null,
  recargos: [],
};

export const REGLA_EJECUTIVA: Regla = {
  ...REGLA_NOCTURNA,
  id: 22,
  orden: 2,
  nombre: 'Ejecutiva',
  nombre_publico: '',
  condiciones: [{ dato: 'origen_zona', operador: 'es', valor: 'Aeropuerto' }],
  formula: 'FIJO',
  parametros: { precio: 25000 },
  minimo: null,
};

export const REGLA_GENERAL: Regla = {
  ...REGLA_NOCTURNA,
  id: 20,
  orden: 99,
  nombre: 'Regla general',
  nombre_publico: '',
  es_general: true,
  condiciones: [],
  parametros: { banderazo: 1500, por_km: 700, por_minuto: 150 },
  minimo: 6000,
};

export const RECARGO_NOCTURNO: Recargo = {
  id: 31,
  nombre: 'Nocturno',
  tipo: 'PORCENTAJE',
  valor: 20,
  unidad: null,
  cantidad_incluida: 0,
  aplica: 'AUTOMATICO',
  condiciones: [{ dato: 'horario', operador: 'entre', valor: ['22:00', '06:00'] }],
  tope: 5000,
  visible_pasajero: true,
  requiere_comprobante: false,
  activo: true,
  orden: 0,
};

type Lista = { id: number }[];

export class ServidorTarifasFalso {
  resumen: ResumenTarifas = {
    vigente: { id: 1, numero: 1, vigente_desde: '2026-11-20T12:00:00Z' },
    programada: null,
    borrador: { id: 2, numero: 2, vigente_desde: null, cambios: 3, usar_precios_fijos: true },
    puede_publicar: true,
  } as ResumenTarifas;
  listas: Record<string, Lista> = {
    'precios-fijos': [PRECIO_PROVIDENCIA],
    reglas: [REGLA_NOCTURNA, REGLA_EJECUTIVA, REGLA_GENERAL],
    recargos: [RECARGO_NOCTURNO],
    zonas: [ZONA_AEROPUERTO],
    porticos: [],
    'tramos-peaje': [],
    'franjas-peaje': [],
    feriados: [],
  };
  politicaCobro: PoliticaCobro = {
    fuente_km: 'DESPACHADOR',
    ajuste_conductor: 'CON_MOTIVO',
    tope_ajuste: 5000,
    redondeo: 100,
    despachador_puede_publicar: false,
    motivos_ajuste: ['Peaje distinto al estimado', 'Tiempo de espera'],
    espera_aprobacion_min: 5,
    mostrar_precio_pasajero: false,
  };
  politicaPeajes: PoliticaPeajes = {
    modo: 'INCLUIDOS',
    monto_fijo: null,
    condiciones: [],
    paga: 'PASAJERO',
    reembolso: 'DESCUENTO_EN_CAJA',
    tope_sin_aprobacion: null,
    requiere_comprobante: false,
  };
  revision: Revision = {
    errores: [],
    avisos: [{ donde: 'Regla «Ejecutiva»', mensaje: 'Nunca se usa: todas sus rutas tienen precio por ruta.', clave: 'aviso-ejecutiva', aceptado: false }],
    cambios: {
      precios_fijos: { agregados: 1, quitados: 0, cambiados: 2 },
      reglas: { agregados: 0, quitados: 0, cambiados: 0 },
      recargos: { agregados: 0, quitados: 0, cambiados: 0 },
      zonas: { agregados: 0, quitados: 0, cambiados: 0 },
      porticos: { agregados: 0, quitados: 0, cambiados: 0 },
    },
    puede_publicar: true,
  } as Revision;
  versiones: Version[] = [];
  cotizacion: Cotizacion = {
    version: 2,
    origen_precio: 'PRECIO_FIJO',
    nombre: 'Aeropuerto → Providencia',
    nombre_publico: 'Precio fijo',
    lineas: [
      { tipo: 'BASE', concepto: 'Aeropuerto → Providencia', cantidad: 1, monto: 20000, aplicado_por: 'SISTEMA', visible_pasajero: true },
      { tipo: 'RECARGO', concepto: 'Retiro en aeropuerto', cantidad: 1, monto: 3000, aplicado_por: 'SISTEMA', visible_pasajero: true },
    ],
    base: 20000,
    recargos: 3000,
    descuento: 0,
    redondeo: 0,
    subtotal: 23000,
    peajes: 0,
    total: 23000,
    por_calcular: null,
    origen_comuna: null,
    destino_comuna: '13123',
    origen_zonas: ['Aeropuerto'],
    destino_zonas: [],
    feriado: false,
  };
  /** Cuerpos recibidos: «MÉTODO ruta» → cuerpos en orden. */
  cuerpos: Record<string, unknown[]> = {};
  private programadas = new Map<string, Respuesta>();
  private siguienteId = 100;
  private readonly anterior: ServidorAuthFalso['api'];

  constructor(auth: ServidorAuthFalso) {
    this.anterior = auth.api;
    auth.api = (peticion, url) => this.atender(peticion, url);
  }

  /** La próxima petición a «MÉTODO /ruta/» responde esto. */
  siguiente(clave: string, respuesta: Respuesta) {
    this.programadas.set(clave, respuesta);
  }

  recibidos(clave: string): unknown[] {
    return this.cuerpos[clave] ?? [];
  }

  private async atender(peticion: Request, url: URL): Promise<Respuesta> {
    const ruta = url.pathname;
    if (!ruta.startsWith('/api/tarifas/') && ruta !== '/api/categorias-vehiculo/') return this.anterior!(peticion, url);
    const metodo = peticion.method;
    const generica = ruta.replace(/\/\d+\/$/, '/{id}/');
    const clave = `${metodo} ${generica}`;
    let cuerpo: unknown = null;
    if (metodo !== 'GET' && metodo !== 'DELETE') {
      const tipo = peticion.headers.get('content-type') ?? '';
      cuerpo = tipo.includes('json') ? await peticion.json() : 'multipart';
    }
    (this.cuerpos[clave] ??= []).push(cuerpo);
    const programada = this.programadas.get(clave);
    if (programada) {
      this.programadas.delete(clave);
      return programada;
    }

    if (ruta === '/api/categorias-vehiculo/') return { estado: 200, cuerpo: [{ id: 5, nombre: 'Van', activa: true }] };
    if (ruta === '/api/tarifas/') return { estado: 200, cuerpo: this.resumen };
    if (ruta === '/api/tarifas/comunas/') return { estado: 200, cuerpo: COMUNAS };
    if (ruta === '/api/tarifas/geocercas/') return { estado: 200, cuerpo: [{ id: 9, nombre: 'SCL' }] };
    if (ruta === '/api/tarifas/versiones/') return { estado: 200, cuerpo: this.versiones };
    if (ruta === '/api/tarifas/validar/') return { estado: 200, cuerpo: this.revision };
    if (ruta === '/api/tarifas/avisos/aceptar/') {
      const { clave } = cuerpo as { clave: string };
      this.revision = { ...this.revision, avisos: this.revision.avisos.map((a) => (a.clave === clave ? { ...a, aceptado: true } : a)) };
      return { estado: 200, cuerpo: this.revision };
    }
    if (ruta === '/api/tarifas/plantilla/') {
      this.resumen = { ...this.resumen, borrador: { ...(this.resumen.borrador ?? { numero: 1, creada_en: '2026-12-02T12:00:00-03:00' }), cambios: 9 } } as typeof this.resumen;
      return { estado: 200, cuerpo: this.resumen };
    }
    if (ruta === '/api/tarifas/simular/') return { estado: 200, cuerpo: this.cotizacion };
    if (ruta === '/api/tarifas/reglas/ejemplo/') {
      // El motor de verdad está en el backend; aquí basta un total coherente para la pantalla.
      const { formula, parametros } = cuerpo as { formula: string; parametros: Record<string, number> };
      const total = formula === 'FIJO' ? parametros.precio : (parametros.banderazo ?? 0) + 15 * (parametros.por_km ?? 0) + 25 * (parametros.por_minuto ?? 0);
      return { estado: 200, cuerpo: { total: Number.isFinite(total) ? total : null, km: '15.0', minutos: 25, horas: '2.0' } };
    }
    if (/^\/api\/tarifas\/zonas\/\d+\/forma\/$/.test(ruta)) return { estado: 200, cuerpo: { geometria: null } };
    if (ruta === '/api/tarifas/borrador/') {
      if (metodo === 'DELETE') {
        this.resumen = { ...this.resumen, borrador: null };
        return { estado: 204 };
      }
      this.resumen = { ...this.resumen, borrador: { ...this.resumen.borrador!, ...(cuerpo as object) } };
      return { estado: 200, cuerpo: this.resumen };
    }
    if (ruta === '/api/tarifas/publicar/') {
      const { vigente_desde: desde } = cuerpo as { vigente_desde?: string | null };
      const numero = this.resumen.borrador?.numero ?? 2;
      this.resumen = desde
        ? { ...this.resumen, borrador: null, programada: { id: 2, numero, vigente_desde: desde } }
        : { ...this.resumen, borrador: null, vigente: { id: 2, numero, vigente_desde: '2026-12-01T12:00:00Z' } };
      return { estado: 200, cuerpo: this.resumen };
    }
    if (ruta === '/api/tarifas/politica-cobro/') {
      if (metodo === 'PATCH') this.politicaCobro = { ...this.politicaCobro, ...(cuerpo as object) };
      return { estado: 200, cuerpo: this.politicaCobro };
    }
    if (ruta === '/api/tarifas/politica-peajes/') {
      if (metodo === 'PATCH') this.politicaPeajes = { ...this.politicaPeajes, ...(cuerpo as object) };
      return { estado: 200, cuerpo: this.politicaPeajes };
    }
    if (ruta === '/api/tarifas/reglas/reordenar/') {
      const { ids } = cuerpo as { ids: number[] };
      const reglas = this.listas.reglas as Regla[];
      this.listas.reglas = reglas.map((r) => (r.es_general ? r : { ...r, orden: ids.indexOf(r.id) + 1 }));
      return { estado: 200, cuerpo: this.listas.reglas };
    }
    if (ruta.endsWith('/importar/')) {
      return { estado: 200, cuerpo: { filas: [{ fila: 2, datos: {}, errores: [] }], validas: 1, con_errores: 0, guardadas: 0 } };
    }

    const coincide = ruta.match(/^\/api\/tarifas\/([a-z-]+)\/(?:(\d+)\/)?$/);
    if (!coincide || !(coincide[1] in this.listas)) return { estado: 404, cuerpo: { detail: 'No encontrado.' } };
    const [, recurso, id] = coincide;
    const lista = this.listas[recurso];
    if (!id && metodo === 'GET') return { estado: 200, cuerpo: lista };
    if (!id && metodo === 'POST') {
      const nuevo: Record<string, unknown> & { id: number } = { ...(cuerpo as object), id: ++this.siguienteId };
      if (recurso === 'precios-fijos') {
        const nombre = (comuna: unknown, zona: unknown) =>
          COMUNAS.find((c) => c.codigo === comuna)?.nombre ?? (this.listas.zonas as Zona[]).find((z) => z.id === zona)?.nombre ?? '';
        nuevo.origen_nombre = nombre(nuevo.origen_comuna, nuevo.origen_zona);
        nuevo.destino_nombre = nombre(nuevo.destino_comuna, nuevo.destino_zona);
      }
      this.listas[recurso] = [...lista, nuevo];
      return { estado: 201, cuerpo: nuevo };
    }
    const actual = lista.find((x) => x.id === Number(id));
    if (!actual) return { estado: 404, cuerpo: { detail: 'No encontrado.' } };
    if (metodo === 'DELETE') {
      this.listas[recurso] = lista.filter((x) => x !== actual);
      return { estado: 204 };
    }
    const editado = { ...actual, ...(cuerpo as object) };
    this.listas[recurso] = lista.map((x) => (x === actual ? editado : x));
    return { estado: 200, cuerpo: editado };
  }
}
