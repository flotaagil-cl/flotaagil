/** CC-20: vistas operativas donde el despachador puede actuar de inmediato (Inicio, Mapa, Reservas y Vuelos de hoy). */
const RUTAS_OPERATIVAS = ['/inicio', '/mapa', '/reservas', '/vuelos-de-hoy'];

/** Inicio es la ruta raíz del panel; Reservas incluye sus subrutas (detalle, nueva, contingencia, ajustes). */
export function esVistaOperativa(pathname: string): boolean {
  if (pathname === '/') return true;
  return RUTAS_OPERATIVAS.some((ruta) => pathname === ruta || pathname.startsWith(`${ruta}/`));
}
