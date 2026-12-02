/**
 * Servidor de autenticación falso que imita al backend:
 *
 * - login con `{detail, code}` en los errores; solo acepta JSON (415 si no);
 * - refresh con rotación y lista negra; el rechazo responde 401 SIN Set-Cookie;
 * - logout idempotente: 204 con borrado de la cookie aunque falte, esté vencida o ya invalidada;
 * - las demás rutas de /api/ aceptan solo access vigentes; las atiende `api` si se instaló (p. ej. el servidor
 *   de reservas falso) o, si no, un /api/viajes/ mínimo.
 *
 * La cookie es una sola para todas las «pestañas» (`frasco`), como en el navegador. El servidor procesa cada
 * petición en el orden en que llega (lee la cookie al enviarse), pero la entrega de la respuesta puede quedar
 * retenida (`retener`) para que la prueba decida en qué orden llegan: al entregarse se aplica el Set-Cookie y
 * se resuelve la promesa. Así el orden es determinista y no depende del tiempo.
 */

import type { Usuario } from '../api/auth';

interface UsuarioFalso extends Usuario {
  password: string;
  bloqueado?: boolean;
}

const EMPRESA = { id: 1, razon_social: 'Transportes Andes Demo SpA', slug: 'transportes-andes', modulo_cuentas: true, apariencia: { paleta: 'tiffany' as const, logo: null, nombre_marca: '', iniciales: '' } };
/** HU-75: el administrador tiene todos; el despachador, los de siempre; los demás roles, ninguno. */
export const TODOS_LOS_MODULOS: Usuario['modulos'] = ['MAPA', 'RESERVAS', 'VUELOS', 'CHAT', 'CONVENIOS', 'VEHICULOS', 'CONDUCTORES', 'CAJA', 'REPORTES', 'CONFIGURACION', 'TARIFAS'];
export const MODULOS_DESPACHADOR: Usuario['modulos'] = ['MAPA', 'RESERVAS', 'VUELOS', 'CHAT', 'CONVENIOS'];

export const USUARIOS: UsuarioFalso[] = [
  { id: 1, nombre: 'Ana Admin', email: 'admin@andes.example', rol: 'ADMINISTRADOR', empresa: EMPRESA, modulos: TODOS_LOS_MODULOS, password: 'clave', debe_cambiar_password: false, debe_aceptar_privacidad: false },
  { id: 2, nombre: 'Diego Despacho', email: 'despacho@andes.example', rol: 'DESPACHADOR', empresa: EMPRESA, modulos: MODULOS_DESPACHADOR, password: 'clave', debe_cambiar_password: false, debe_aceptar_privacidad: false },
  { id: 3, nombre: 'Carla Conductora', email: 'conductor@andes.example', rol: 'CONDUCTOR', empresa: EMPRESA, modulos: [], password: 'clave', debe_cambiar_password: false, debe_aceptar_privacidad: false },
  { id: 4, nombre: 'Berta Bloqueada', email: 'bloqueada@andes.example', rol: 'DESPACHADOR', empresa: EMPRESA, modulos: MODULOS_DESPACHADOR, password: 'clave', bloqueado: true, debe_cambiar_password: false, debe_aceptar_privacidad: false },
  { id: 5, nombre: 'Clara Cliente', email: 'convenio@andes.example', rol: 'CONVENIO', empresa: EMPRESA, modulos: [], password: 'clave', debe_cambiar_password: false, debe_aceptar_privacidad: false },
  { id: 7, nombre: 'Tomás Temporal', email: 'temporal@andes.example', rol: 'DESPACHADOR', empresa: EMPRESA, modulos: MODULOS_DESPACHADOR, password: 'Temporal123', debe_cambiar_password: true, debe_aceptar_privacidad: false },
  { id: 6, nombre: 'Pablo Pasajero', email: 'pasajero@andes.example', rol: 'PASAJERO', empresa: EMPRESA, modulos: [], password: 'clave', debe_cambiar_password: false, debe_aceptar_privacidad: false },
  // DC-44: cuenta antigua, sin el consentimiento registrado.
  { id: 8, nombre: 'Olga Antigua', email: 'antigua@andes.example', rol: 'PASAJERO', empresa: EMPRESA, modulos: [], password: 'clave', debe_cambiar_password: false, debe_aceptar_privacidad: true },
];

interface Pendiente {
  ruta: string;
  entregar(): void;
}

export interface Respuesta {
  estado: number;
  cuerpo?: unknown;
  /** undefined = sin Set-Cookie; null = borra la cookie; string = nuevo refresh. */
  cookie?: string | null;
}

export class ServidorAuthFalso {
  frasco: { refresh: string | null } = { refresh: null };
  llamadas: string[] = [];
  /** false: todas las peticiones fallan por red (TypeError). */
  enLinea = true;
  /** Ejecuta el logout pero la respuesta se pierde (el navegador no recibe el 204 ni el Set-Cookie). */
  perderRespuestaLogout = false;
  limitarLogin = false;
  rechazarOrigen = false;
  pendientes: Pendiente[] = [];
  /** URL completa (ruta + query) de cada petición, en orden. */
  urls: string[] = [];

  private fallas = new Map<string, number | 'red'>();
  /** Atiende las rutas protegidas que no son de auth (ya con el access verificado). */
  api: ((peticion: Request, url: URL) => Promise<Respuesta>) | null = null;

  private retenidas = new Set<string>();
  private refreshVigentes = new Map<string, UsuarioFalso>();
  private listaNegra = new Set<string>();
  private sesionesExpiradas = new Set<string>();
  private accessVigentes = new Map<string, UsuarioFalso>();
  private contador = 0;

  /** Las respuestas de esta ruta quedan retenidas hasta `entregar`. */
  retener(ruta: string) {
    this.retenidas.add(ruta);
  }

  soltar(ruta: string) {
    this.retenidas.delete(ruta);
  }

  /** Esa ruta responde con ese estado (cuerpo HTML, como un proxy) o falla por red, hasta `reparar`. */
  fallar(ruta: string, falla: number | 'red') {
    this.fallas.set(ruta, falla);
  }

  reparar(ruta?: string) {
    if (ruta) this.fallas.delete(ruta);
    else this.fallas.clear();
  }

  /** Entrega la respuesta retenida número `indice` (en orden de llegada al servidor). */
  entregar(indice = 0) {
    const [pendiente] = this.pendientes.splice(indice, 1);
    if (!pendiente) throw new Error(`No hay respuesta retenida en la posición ${indice}.`);
    pendiente.entregar();
  }

  /** Todos los access emitidos dejan de servir (como al pasar JWT_ACCESS_MIN). */
  vencerAccess() {
    this.accessVigentes.clear();
  }

  /** El refresh vigente pasa a rechazarse con sesion_expirada (tope de 12 h). */
  expirarSesion() {
    if (this.frasco.refresh) this.sesionesExpiradas.add(this.frasco.refresh);
  }

  /** Inicia una sesión directamente (como si el navegador ya tuviera la cookie). */
  sembrarSesion(email = 'despacho@andes.example'): string {
    const usuario = USUARIOS.find((u) => u.email === email)!;
    const refresh = this.emitirRefresh(usuario);
    this.frasco.refresh = refresh;
    return refresh;
  }

  cuenta(ruta: string): number {
    return this.llamadas.filter((llamada) => llamada === ruta).length;
  }

  fetch = async (entrada: Request | string, init?: RequestInit): Promise<Response> => {
    const peticion = entrada instanceof Request ? entrada : new Request(entrada, init);
    const url = new URL(peticion.url);
    const ruta = `${peticion.method} ${url.pathname}`;
    this.llamadas.push(ruta);
    this.urls.push(`${peticion.method} ${url.pathname}${url.search}`);
    if (!this.enLinea) throw new TypeError('Failed to fetch');
    const falla = this.fallas.get(ruta);
    if (falla === 'red') throw new TypeError('Failed to fetch');
    if (falla) return new Response('<html>Error</html>', { status: falla, headers: { 'Content-Type': 'text/html' } });
    // La cookie se lee al enviar, igual que en el navegador.
    const cookie = this.frasco.refresh;
    const respuesta = await this.atender(ruta, peticion, cookie, url);
    if (ruta === 'POST /api/auth/logout/' && this.perderRespuestaLogout) {
      throw new TypeError('Failed to fetch');
    }
    const entregar = () => {
      if (respuesta.cookie !== undefined) this.frasco.refresh = respuesta.cookie;
      return new Response(respuesta.cuerpo === undefined ? null : JSON.stringify(respuesta.cuerpo), {
        status: respuesta.estado,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    if (!this.retenidas.has(ruta)) return entregar();
    return new Promise((resolver) => {
      this.pendientes.push({ ruta, entregar: () => resolver(entregar()) });
    });
  };

  private emitirRefresh(usuario: UsuarioFalso): string {
    const refresh = `R${++this.contador}`;
    this.refreshVigentes.set(refresh, usuario);
    return refresh;
  }

  private emitirAccess(usuario: UsuarioFalso): string {
    const access = `A${++this.contador}`;
    this.accessVigentes.set(access, usuario);
    return access;
  }

  private async atender(ruta: string, peticion: Request, cookie: string | null, url: URL): Promise<Respuesta> {
    if (ruta.startsWith('POST /api/auth/')) {
      if (!peticion.headers.get('Content-Type')?.startsWith('application/json')) {
        return { estado: 415, cuerpo: { detail: 'Tipo de medio no soportado.', code: 'unsupported_media_type' } };
      }
      if (this.rechazarOrigen) {
        return { estado: 403, cuerpo: { detail: 'Origen no permitido.', code: 'origen_no_permitido' } };
      }
    }
    if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/') && this.api) {
      const access = peticion.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
      if (!this.accessVigentes.has(access)) return { estado: 401, cuerpo: { detail: 'Token inválido.', code: 'token_not_valid' } };
      return this.api(peticion, url);
    }
    switch (ruta) {
      case 'POST /api/auth/token/':
        return this.login((await peticion.json()) as { email: string; password: string });
      case 'POST /api/auth/refresh/':
        return this.refresh(cookie);
      case 'GET /api/configuracion-publica/':
        return { estado: 200, cuerpo: { soporte_correo: this.soporteCorreo } };
      case 'POST /api/mi-cuenta/privacidad/': {
        const usuario = this.accessVigentes.get(peticion.headers.get('Authorization')?.replace('Bearer ', '') ?? '');
        if (!usuario) return { estado: 401, cuerpo: { detail: 'Token inválido.', code: 'token_not_valid' } };
        this.privacidad.add(usuario.id);
        return { estado: 200, cuerpo: { aceptada_en: '2026-11-11T12:00:00Z', version: '2026-11' } };
      }
      case 'POST /api/auth/password/': {
        // DC-40: cambio de la temporal (DC-14). Sin cambio de canal: la sesión siguiente se pide con login.
        const access = peticion.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
        const usuario = this.accessVigentes.get(access);
        if (!usuario) return { estado: 401, cuerpo: { detail: 'Token inválido.', code: 'token_not_valid' } };
        const { password_actual, password_nueva } = (await peticion.json()) as { password_actual: string; password_nueva: string };
        if (this.efectivo(usuario).password !== password_actual) {
          return { estado: 400, cuerpo: { password_actual: ['La contraseña actual no es correcta.'] } };
        }
        this.cambios.set(usuario.id, { password: password_nueva, debe_cambiar_password: false });
        return { estado: 200, cuerpo: { access: this.emitirAccess(this.efectivo(usuario)) } };
      }
      case 'POST /api/auth/logout/':
        if (cookie) this.listaNegra.add(cookie);
        return { estado: 204, cookie: null };
      case 'GET /api/auth/yo/':
      case 'GET /api/viajes/':
      case 'POST /api/viajes/': {
        const access = peticion.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
        const usuario = this.accessVigentes.get(access);
        if (!usuario) return { estado: 401, cuerpo: { detail: 'Token inválido.', code: 'token_not_valid' } };
        if (ruta === 'GET /api/auth/yo/') return { estado: 200, cuerpo: publico(this.efectivo(usuario)) };
        if (ruta === 'POST /api/viajes/') return { estado: 201, cuerpo: { recibido: await peticion.json() } };
        return { estado: 200, cuerpo: { count: 0, next: null, previous: null, results: [] } };
      }
      default:
        return { estado: 404, cuerpo: { detail: 'No encontrado.' } };
    }
  }

  /** Cambios de contraseña hechos en esta prueba (no tocan la lista compartida USUARIOS). */
  private cambios = new Map<number, { password: string; debe_cambiar_password: boolean }>();

  /** SOPORTE_CORREO del servidor (null = sin configurar). */
  soporteCorreo: string | null = null;

  /** DC-44: usuarios que aceptaron el aviso en esta prueba. */
  private privacidad = new Set<number>();

  /** DC-73: permite simular empresa sin módulo de cuentas en pruebas del panel. */
  moduloCuentas: boolean | null = null;

  /** CC-27: apariencia de la empresa que trae la sesión en esta prueba. */
  apariencia: Usuario['empresa']['apariencia'] | null = null;

  /** HU-75: módulos del despachador en esta prueba, por id de usuario. */
  modulos = new Map<number, Usuario['modulos']>();

  private efectivo(usuario: UsuarioFalso): UsuarioFalso {
    const aceptada = this.privacidad.has(usuario.id) ? { debe_aceptar_privacidad: false } : {};
    const empresa =
      this.moduloCuentas !== null || this.apariencia !== null
        ? {
            empresa: {
              ...usuario.empresa,
              modulo_cuentas: this.moduloCuentas ?? usuario.empresa.modulo_cuentas,
              apariencia: this.apariencia ?? usuario.empresa.apariencia,
            },
          }
        : {};
    const modulos = this.modulos.has(usuario.id) ? { modulos: this.modulos.get(usuario.id)! } : {};
    return { ...usuario, ...this.cambios.get(usuario.id), ...aceptada, ...empresa, ...modulos };
  }

  private login({ email, password }: { email: string; password: string }): Respuesta {
    if (this.limitarLogin) return { estado: 429, cuerpo: { detail: 'Demasiadas solicitudes.', code: 'throttled' } };
    const encontrado = USUARIOS.find((u) => u.email === email);
    const usuario = encontrado && this.efectivo(encontrado);
    if (!usuario || usuario.password !== password) {
      return { estado: 401, cuerpo: { detail: 'Correo o contraseña incorrectos.', code: 'credenciales_invalidas' } };
    }
    if (usuario.bloqueado) return { estado: 401, cuerpo: { detail: 'Bloqueada.', code: 'cuenta_bloqueada' } };
    if (usuario.rol === 'CONDUCTOR') {
      return { estado: 403, cuerpo: { detail: 'No corresponde a tu rol.', code: 'rol_no_permitido' } };
    }
    return {
      estado: 200,
      cuerpo: { access: this.emitirAccess(usuario), usuario: publico(usuario) },
      cookie: this.emitirRefresh(usuario),
    };
  }

  private refresh(cookie: string | null): Respuesta {
    const usuario = cookie ? this.refreshVigentes.get(cookie) : undefined;
    if (!cookie || !usuario || this.listaNegra.has(cookie)) {
      return { estado: 401, cuerpo: { detail: 'La sesión no es válida o expiró.', code: 'sesion_invalida' } };
    }
    if (this.sesionesExpiradas.has(cookie)) {
      return { estado: 401, cuerpo: { detail: 'Duración máxima.', code: 'sesion_expirada' } };
    }
    this.listaNegra.add(cookie);
    return { estado: 200, cuerpo: { access: this.emitirAccess(usuario) }, cookie: this.emitirRefresh(usuario) };
  }
}

function publico(usuario: UsuarioFalso): Usuario {
  const { id, nombre, email, rol, empresa, debe_cambiar_password, debe_aceptar_privacidad, modulos } = usuario;
  return { id, nombre, email, rol, empresa, debe_cambiar_password, debe_aceptar_privacidad, modulos };
}
