/** /api/convenios/ falso, montado sobre el servidor de auth falso. Las demás rutas siguen al manejador anterior. */

import type { components } from '../api/esquema';
import type { Respuesta, ServidorAuthFalso } from './servidorAuthFalso';

type ConvenioDetalle = components['schemas']['ConvenioDetalle'];

let siguienteId = 700;

export function convenioDePrueba(cambios: Partial<ConvenioDetalle> = {}): ConvenioDetalle {
  return {
    id: cambios.id ?? ++siguienteId,
    cliente_nombre: 'Minera Sintética S.A.',
    cliente_rut: '76543210-3',
    estado: 'APROBADO',
    activo: true,
    tiene_cuenta: true,
    reservas: 0,
    direccion: 'Av. Apoquindo 3000, Las Condes',
    encargado_nombre: 'Elena Encargada',
    encargado_email: 'elena@minera.example',
    encargado_telefono: '+56900008001',
    motivo_rechazo: null,
    revisado_por: null,
    revisado_en: null,
    creado_en: '2026-07-15T12:00:00Z',
    contacto_correo: null,
    viajes_estimados_mes: null,
    correos_autorizados: [],
    admite_clave: false,
    clave_vigente: false,
    clave_generada_en: null,
    ...cambios,
  };
}

export class ServidorConveniosFalso {
  convenios: ConvenioDetalle[] = [];
  cuerpos: { ruta: string; cuerpo: unknown }[] = [];
  password = 'ClaveSintetica23';
  auditoria: components['schemas']['RegistroAuditoria'][] = [];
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
    if (!url.pathname.startsWith('/api/convenios/')) return this.anterior!(peticion, url);
    const ruta = `${peticion.method} ${url.pathname}`;
    const texto = peticion.method === 'GET' ? '' : await peticion.text();
    const cuerpo = texto ? (JSON.parse(texto) as Record<string, unknown>) : undefined;
    if (cuerpo) this.cuerpos.push({ ruta, cuerpo });
    const programada = this.programadas.get(ruta)?.shift();
    if (programada) return programada;

    if (ruta === 'GET /api/convenios/') {
      const estado = url.searchParams.get('estado');
      const q = url.searchParams.get('q')?.toLowerCase();
      const filas = this.convenios
        .filter((c) => estado === null || c.estado === estado)
        .filter((c) => !q || c.cliente_nombre.toLowerCase().includes(q) || c.cliente_rut.includes(q))
        .map((c) => ({ id: c.id, cliente_nombre: c.cliente_nombre, cliente_rut: c.cliente_rut, estado: c.estado, activo: c.activo, tiene_cuenta: c.tiene_cuenta, reservas: c.reservas }));
      return { estado: 200, cuerpo: { count: filas.length, next: null, previous: null, results: filas } };
    }
    if (ruta === 'POST /api/convenios/') {
      const nuevo = convenioDePrueba({ ...(cuerpo as Partial<ConvenioDetalle>), tiene_cuenta: false, encargado_email: null });
      this.convenios.push(nuevo);
      return { estado: 201, cuerpo: nuevo };
    }
    const detalle = /^\/api\/convenios\/(\d+)\/(aprobar\/|rechazar\/|desactivar\/|activar\/|restablecer-password\/|regenerar-clave\/|revocar-clave\/|auditoria\/)?$/.exec(url.pathname);
    const convenio = detalle && this.convenios.find((c) => c.id === Number(detalle[1]));
    if (!convenio) return { estado: 404, cuerpo: { detail: 'No encontrado.' } };
    if (detalle[2] === 'auditoria/') {
      const pagina = Number(url.searchParams.get('page') ?? 1);
      const filas = this.auditoria.slice((pagina - 1) * 25, pagina * 25);
      return { estado: 200, cuerpo: { count: this.auditoria.length, next: this.auditoria.length > pagina * 25 ? 'x' : null, previous: pagina > 1 ? 'x' : null, results: filas } };
    }
    const registrar = (accion: string) =>
      this.auditoria.unshift({ id: this.auditoria.length + 1, accion, usuario: 'Ana Admin', creado_en: '2026-07-15T12:00:00Z' });
    if (detalle[2] === 'restablecer-password/') {
      if (convenio.estado === 'RECHAZADO') {
        return {
          estado: 409,
          cuerpo: { detail: 'No se puede restablecer la contraseña de un convenio rechazado.', code: 'estado_convenio' },
        };
      }
      this.password = `${this.password}N`;
      registrar('CAMBIO_CLAVE');
      return { estado: 201, cuerpo: { password_temporal: this.password, vence_en: '2026-07-18T12:00:00Z' } };
    }
    const cambios: Record<string, Partial<ConvenioDetalle>> = {
      'aprobar/': {
        estado: 'APROBADO',
        activo: true,
        revisado_por: 'Ana Admin',
        revisado_en: '2026-07-15T12:00:00Z',
        ...(Array.isArray(cuerpo?.correos_autorizados) ? { correos_autorizados: cuerpo.correos_autorizados as string[] } : {}),
      },
      'rechazar/': { estado: 'RECHAZADO', activo: false, motivo_rechazo: String(cuerpo?.motivo ?? '') },
      'desactivar/': { estado: 'INACTIVO', activo: false },
      'activar/': { estado: 'APROBADO', activo: true },
      // CC-23: la clave nunca viaja al panel; solo si hay una vigente y cuándo se generó.
      'regenerar-clave/': { clave_vigente: true, clave_generada_en: '2026-11-24T12:00:00Z' },
      'revocar-clave/': { clave_vigente: false },
    };
    if (detalle[2]) {
      Object.assign(convenio, cambios[detalle[2]]);
      registrar(detalle[2].replace('/', '').toUpperCase());
      return { estado: 200, cuerpo: convenio };
    }
    if (peticion.method === 'PATCH') Object.assign(convenio, cuerpo);
    return { estado: 200, cuerpo: convenio };
  }
}
