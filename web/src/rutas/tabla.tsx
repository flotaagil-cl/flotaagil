/**
 * Tabla única de rutas. De aquí salen el router, la guarda por rol, el menú y la validación de `volver`.
 *
 * La guarda por rol es solo UX: la seguridad la pone el backend (401/403 y aislamiento por empresa).
 *
 * Todo se carga con `lazy`: el paquete inicial lleva solo el router y los contextos. La sesión, el marco del
 * panel y cada pantalla llegan en su chunk. El `handle` (título, menú, roles) queda aquí, estático, para que
 * el menú y la guarda no carguen código de las pantallas. scripts/verificar-carga.mjs comprueba al final del
 * build que el paquete inicial y el portal no cargan nada del panel ni de la sesión, y el login nada de
 * reservas ni del portal.
 */

import { Navigate, type RouteObject } from 'react-router';
import type { Modulo, Rol } from '../api/auth';
import { Cargando } from '../componentes/Cargando';
import { ErrorDeRuta } from '../componentes/ErrorDeRuta';

import type { NombreIcono } from '../diseno/iconos';

export type SeccionMenu = 'operacion' | 'flota' | 'administracion';

export interface Manejo {
  titulo: string;
  /** Aparece en el menú. */
  menu?: boolean;
  /** Grupo del menú lateral del panel. */
  seccion?: SeccionMenu;
  /** Ícono decorativo en el menú lateral. */
  icono?: NombreIcono;
  /** Roles que pueden verla; sin roles, cualquiera con sesión del panel. */
  roles?: Rol[];
  /** HU-56 (CC-22): solo en el menú de las empresas con el módulo de cuentas (WhatsApp con el pasajero). */
  conModulo?: boolean;
  /** HU-75 (DC-79): módulo del panel; el despachador la ve solo si lo tiene activo (el administrador, siempre). */
  modulo?: Modulo;
}

export const ROLES_PANEL: Rol[] = ['ADMINISTRADOR', 'DESPACHADOR'];
/** Solo el administrador (Usuarios, moderación del chat). */
export const ROLES_ADMIN: Rol[] = ['ADMINISTRADOR'];
/** HU-33: cuentas web de la empresa cliente (HU-34) y del pasajero (HU-35), con el mismo inicio de sesión. */
export const ROLES_CONVENIO: Rol[] = ['CONVENIO'];
export const ROLES_PASAJERO: Rol[] = ['PASAJERO'];

/** HU-33: adónde llega cada rol después de iniciar sesión. */
export function inicioDeRol(rol: Rol): string {
  if (rol === 'CONVENIO') return '/mi-convenio';
  // HU-39: el pasajero llega a pedir su traslado.
  if (rol === 'PASAJERO') return '/pedir';
  return '/';
}

/** Pantallas del panel (con sesión). Las nuevas se agregan aquí, ordenadas por sección del menú. */
export const pantallasDelPanel: RouteObject[] = [
  // --- OPERACIÓN ---
  {
    index: true,
    lazy: async () => ({ Component: (await import('../paginas/Inicio')).Inicio }),
    handle: { titulo: 'Inicio', menu: true, seccion: 'operacion', icono: 'inicio', roles: ROLES_PANEL } satisfies Manejo,
  },
  {
    path: 'mapa',
    lazy: async () => ({ Component: (await import('../mapa/Mapa')).Mapa }),
    handle: { titulo: 'Mapa', menu: true, seccion: 'operacion', icono: 'mapa', roles: ROLES_PANEL, modulo: 'MAPA' } satisfies Manejo,
  },
  {
    path: 'reservas',
    handle: { titulo: 'Reservas', menu: true, seccion: 'operacion', icono: 'calendario', roles: ROLES_PANEL, modulo: 'RESERVAS' } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../reservas/paginas/Listado')).Listado }) },
      {
        path: 'nueva',
        lazy: async () => ({ Component: (await import('../reservas/paginas/Nueva')).Nueva }),
        handle: { titulo: 'Nueva reserva', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: 'contingencia',
        lazy: async () => ({ Component: (await import('../reservas/paginas/Contingencia')).Contingencia }),
        handle: { titulo: 'Reserva de contingencia', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        // CC-28 (HU-85): ajustes de conductores que esperan aprobación.
        path: 'ajustes',
        lazy: async () => ({ Component: (await import('../reservas/precio/BandejaAjustes')).BandejaAjustes }),
        handle: { titulo: 'Ajustes por aprobar', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('../reservas/paginas/Detalle')).Detalle }),
        handle: { titulo: 'Reserva', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: ':id/editar',
        lazy: async () => ({ Component: (await import('../reservas/paginas/Editar')).Editar }),
        handle: { titulo: 'Editar reserva', roles: ROLES_PANEL } satisfies Manejo,
      },
    ],
  },
  {
    // HU-69: llegadas y salidas del día, con contadores y refresco cada minuto.
    path: 'vuelos-de-hoy',
    lazy: async () => ({ Component: (await import('../vuelos/VuelosDeHoy')).VuelosDeHoy }),
    handle: { titulo: 'Vuelos de hoy', menu: true, seccion: 'operacion', icono: 'avion', roles: ROLES_PANEL, modulo: 'VUELOS' } satisfies Manejo,
  },
  {
    path: 'chat',
    handle: { titulo: 'Chat', menu: true, seccion: 'operacion', icono: 'mensaje', roles: ROLES_PANEL, modulo: 'CHAT' } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../chat/paginas/Chat')).Chat }) },
      {
        path: 'moderacion',
        lazy: async () => ({ Component: (await import('../chat/paginas/Moderacion')).Moderacion }),
        handle: { titulo: 'Moderación del chat', roles: ROLES_ADMIN } satisfies Manejo,
      },
      { path: ':id', lazy: async () => ({ Component: (await import('../chat/paginas/Chat')).Chat }) },
    ],
  },
  {
    path: 'conversaciones',
    // HU-67 (CC-19): el canal se retiró; queda el historial en solo lectura.
    // Oculto del menú del panel (sin borrar código).
    handle: { titulo: 'Historial WhatsApp', /* menu: true, */ seccion: 'operacion', icono: 'historial', roles: ROLES_PANEL, conModulo: true } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../conversaciones/paginas/Conversaciones')).Conversaciones }) },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('../conversaciones/paginas/Conversacion')).Conversacion }),
        handle: { titulo: 'Historial WhatsApp', roles: ROLES_PANEL } satisfies Manejo,
      },
    ],
  },
  // --- FLOTA Y CLIENTES ---
  {
    path: 'vehiculos',
    handle: { titulo: 'Vehículos', menu: true, seccion: 'flota', icono: 'auto', roles: ROLES_PANEL, modulo: 'VEHICULOS' } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../flota/paginas/Vehiculos')).Vehiculos }) },
      {
        path: 'nuevo',
        lazy: async () => ({ Component: (await import('../flota/paginas/VehiculoNuevo')).VehiculoNuevo }),
        handle: { titulo: 'Nuevo vehículo', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: 'importar',
        lazy: async () => ({ Component: (await import('../flota/paginas/ImportarVehiculos')).ImportarVehiculos }),
        handle: { titulo: 'Cargar vehículos por CSV', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('../flota/paginas/Vehiculo')).Vehiculo }),
        handle: { titulo: 'Vehículo', roles: ROLES_PANEL } satisfies Manejo,
      },
    ],
  },
  {
    path: 'conductores',
    handle: { titulo: 'Conductores', menu: true, seccion: 'flota', icono: 'volante', roles: ROLES_PANEL, modulo: 'CONDUCTORES' } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../flota/paginas/Conductores')).Conductores }) },
      {
        path: 'nuevo',
        lazy: async () => ({ Component: (await import('../flota/paginas/ConductorNuevo')).ConductorNuevo }),
        handle: { titulo: 'Nuevo conductor', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: 'importar',
        lazy: async () => ({ Component: (await import('../flota/paginas/ImportarConductores')).ImportarConductores }),
        handle: { titulo: 'Cargar conductores por CSV', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('../flota/paginas/Conductor')).Conductor }),
        handle: { titulo: 'Conductor', roles: ROLES_PANEL } satisfies Manejo,
      },
    ],
  },
  {
    path: 'convenios',
    // DC-55 (CC-22): el despachador también revisa los convenios.
    handle: { titulo: 'Convenios', menu: true, seccion: 'flota', icono: 'convenios', roles: ROLES_PANEL, modulo: 'CONVENIOS' } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../convenios/paginas/Convenios')).Convenios }) },
      {
        path: ':id',
        lazy: async () => ({ Component: (await import('../convenios/paginas/Convenio')).Convenio }),
        handle: { titulo: 'Convenio' } satisfies Manejo,
      },
    ],
  },
  // --- ADMINISTRACIÓN ---
  {
    path: 'caja',
    lazy: async () => ({ Component: (await import('../caja/Caja')).Caja }),
    handle: { titulo: 'Cierre de caja', menu: true, seccion: 'administracion', icono: 'caja', roles: ROLES_PANEL, modulo: 'CAJA' } satisfies Manejo,
  },
  { path: 'cierre-caja', element: <Navigate to="/caja" replace /> },
  {
    path: 'reportes',
    lazy: async () => ({ Component: (await import('../reportes/paginas/Reportes')).Reportes }),
    handle: { titulo: 'Reportes', menu: true, seccion: 'administracion', icono: 'reportes', roles: ROLES_PANEL, modulo: 'REPORTES' } satisfies Manejo,
  },
  {
    path: 'usuarios',
    lazy: async () => ({ Component: (await import('../usuarios/Usuarios')).Usuarios }),
    handle: { titulo: 'Usuarios', menu: true, seccion: 'administracion', icono: 'usuarios', roles: ROLES_ADMIN } satisfies Manejo,
  },
  {
    // CC-27: exclusiva del administrador, como Usuarios (no es un módulo asignable).
    path: 'apariencia',
    lazy: async () => ({ Component: (await import('../apariencia/Apariencia')).Apariencia }),
    handle: { titulo: 'Apariencia', menu: true, seccion: 'administracion', icono: 'paleta', roles: ROLES_ADMIN } satisfies Manejo,
  },
  {
    // CC-28 (HU-84): tarifas, para el administrador y el despachador con el módulo.
    path: 'tarifas',
    handle: { titulo: 'Tarifas', menu: true, seccion: 'administracion', icono: 'etiqueta', roles: ROLES_PANEL, modulo: 'TARIFAS' } satisfies Manejo,
    children: [
      { index: true, lazy: async () => ({ Component: (await import('../tarifas/Tarifas')).Tarifas }) },
      {
        path: 'reglas/nueva',
        lazy: async () => ({ Component: (await import('../tarifas/EditarRegla')).EditarRegla }),
        handle: { titulo: 'Nueva regla', roles: ROLES_PANEL } satisfies Manejo,
      },
      {
        path: 'reglas/:id',
        lazy: async () => ({ Component: (await import('../tarifas/EditarRegla')).EditarRegla }),
        handle: { titulo: 'Editar regla', roles: ROLES_PANEL } satisfies Manejo,
      },
    ],
  },
  {
    // DC-68: números de emergencia y parámetros de la reserva pública, solo el administrador.
    path: 'configuracion',
    lazy: async () => ({ Component: (await import('../configuracion/Configuracion')).Configuracion }),
    handle: { titulo: 'Configuración', menu: true, seccion: 'administracion', icono: 'configuracion', roles: ROLES_PANEL, modulo: 'CONFIGURACION' } satisfies Manejo,
  },
];

export function crearRutas(pantallas: RouteObject[] = pantallasDelPanel): RouteObject[] {
  const comunes = { hydrateFallbackElement: <Cargando />, errorElement: <ErrorDeRuta /> };
  return [
    {
      // Raíz de sesión (lazy): /login y el panel. El portal y la página no encontrada quedan fuera.
      lazy: async () => ({ Component: (await import('../sesion/RaizSesion')).RaizSesion }),
      ...comunes,
      children: [
        { path: '/login', lazy: async () => ({ Component: (await import('../paginas/Login')).Login }) },
        // Ingreso del portal con la marca de la empresa (HU-38); necesita la sesión, por eso vive aquí.
        {
          path: '/solicitar/:slug/ingresar',
          lazy: async () => ({ Component: (await import('../paginas/IngresarPortal')).IngresarPortal }),
        },
        {
          lazy: async () => ({ Component: (await import('./RutaAutenticada')).RutaAutenticada }),
          children: [
            { path: '/primer-ingreso', lazy: async () => ({ Component: (await import('../paginas/PrimerIngreso')).PrimerIngreso }) },
            // DC-44: aceptar el aviso de privacidad una vez (cuentas antiguas o versión nueva).
            {
              path: '/aceptar-privacidad',
              lazy: async () => ({ Component: (await import('../paginas/AceptarPrivacidad')).AceptarPrivacidad }),
            },
            // HU-44: los viajes del pasajero, próximos y anteriores.
            { path: '/mis-viajes', lazy: async () => ({ Component: (await import('../viajes/MisViajes')).MisViajes }) },
            // HU-43: el viaje del pasajero con su estado, conductor y vuelo.
            { path: '/mis-viajes/:id', lazy: async () => ({ Component: (await import('../viajes/TuViaje')).TuViaje }) },
            // HU-66: soporte del pasajero con la central y botones de emergencia.
            { path: '/soporte', lazy: async () => ({ Component: (await import('../viajes/Soporte')).Soporte }) },
            // HU-45: datos, contraseña y eliminar la cuenta.
            { path: '/mi-perfil', lazy: async () => ({ Component: (await import('../perfil/MiPerfil')).MiPerfil }) },
            // La pantalla «Mis reservas» de HU-35 era una lista de viajes: la reemplaza «Mis viajes» (HU-44).
            { path: '/mis-reservas', element: <Navigate to="/mis-viajes" replace /> },
            // HU-46: la cuenta del convenio con el marco del portal (fuera del marco del panel).
            { path: '/mi-convenio', lazy: async () => ({ Component: (await import('../cuentas-web/MiConvenio')).MiConvenio }) },
            {
              path: '/mi-convenio/viajes',
              lazy: async () => ({ Component: (await import('../cuentas-web/MiConvenio')).ViajesDelConvenio }),
            },
            // HU-39: inicio y pedido del pasajero con el marco del portal (fuera del marco del panel).
            { path: '/pedir/:tipo?', lazy: async () => ({ Component: (await import('../pedido/Pedir')).Pedir }) },
            {
              path: '/',
              lazy: async () => ({ Component: (await import('../componentes/Layout')).Layout }),
              children: pantallas,
            },
          ],
        },
      ],
    },
    {
      // Portal público de la empresa (HU-19): sin sesión ni refresh silencioso.
      path: '/solicitar/:slug',
      lazy: async () => ({ Component: (await import('../portal/LayoutPortal')).LayoutPortal }),
      ...comunes,
      children: [
        // HU-40 (CC-18): sin pedido como invitado; la dirección del portal lleva al ingreso de la empresa.
        {
          index: true,
          lazy: async () => ({ Component: (await import('../portal/paginas/IrAlIngreso')).IrAlIngreso }),
          handle: { completa: true },
        },
        {
          path: 'privacidad',
          lazy: async () => ({ Component: (await import('../portal/paginas/Privacidad')).Privacidad }),
          handle: { titulo: 'Aviso de privacidad' },
        },
        // HU-60: «Reservar sin cuenta» en las empresas con el módulo (sin él, la reserva pública es la portada).
        {
          path: 'reservar',
          lazy: async () => ({ Component: (await import('../portal/paginas/ReservaPublica')).ReservaPublica }),
          handle: { titulo: 'Pedir un traslado' },
        },
        // HU-53 (CC-22): solicitud pública de convenio (solo sin el módulo de cuentas).
        {
          path: 'convenio',
          lazy: async () => ({ Component: (await import('../portal/paginas/SolicitudConvenio')).SolicitudConvenio }),
          handle: { titulo: 'Solicitar un convenio', soloSinModulo: true },
        },
        // HU-56 (CC-22): encuesta de satisfacción desde el correo.
        {
          path: 'encuesta/:token',
          lazy: async () => ({ Component: (await import('../portal/paginas/Encuesta')).Encuesta }),
          handle: { titulo: '¿Cómo fue tu viaje?' },
        },
        // HU-54 (CC-22): el contacto del convenio autoriza o rechaza la reserva.
        {
          path: 'autorizar/:token',
          lazy: async () => ({ Component: (await import('../portal/paginas/AutorizarReserva')).AutorizarReserva }),
          handle: { titulo: 'Autorizar reserva' },
        },
        // HU-64 (CC-19): el enlace del correo que activa la cuenta del pasajero.
        {
          path: 'activar/:token',
          lazy: async () => ({ Component: (await import('../portal/paginas/ActivarEnlace')).ActivarEnlace }),
          handle: { titulo: 'Activar cuenta', requiereModulo: true },
        },
        // HU-51 (CC-22): el enlace del correo que confirma la reserva pública.
        {
          path: 'confirmar/:token',
          lazy: async () => ({ Component: (await import('../portal/paginas/ConfirmarReserva')).ConfirmarReserva }),
          handle: { titulo: 'Confirmar reserva' },
        },
        {
          path: 'registro-empresa',
          lazy: async () => ({ Component: (await import('../portal/paginas/RegistroEmpresa')).RegistroEmpresa }),
          handle: { titulo: 'Registrar convenio', barraMovil: 'oculta', completa: true, requiereModulo: true }, // DC-51: solo con el módulo de cuentas
        },
        {
          path: 'cuenta',
          lazy: async () => ({ Component: (await import('../portal/paginas/CrearCuenta')).CrearCuenta }),
          // HU-38: en el celular el título va en la banda con el degradé, sin la barra.
          handle: { titulo: 'Crear cuenta', barraMovil: 'oculta', completa: true, requiereModulo: true },
        },
        {
          // HU-41: volver a activar la cuenta (reenviar el mensaje o corregir el número).
          path: 'activar',
          lazy: async () => ({ Component: (await import('../portal/paginas/Activar')).Activar }),
          handle: { titulo: 'Activa tu cuenta', barraMovil: 'oculta', completa: true, requiereModulo: true },
        },
      ],
    },
    {
      // HU-35: recuperar la contraseña por correo. Pública, sin la sesión del panel.
      path: '/recuperar',
      lazy: async () => ({ Component: (await import('../cuentas-web/Recuperar')).Recuperar }),
      ...comunes,
    },
    {
      path: '/recuperar/:uid/:token',
      lazy: async () => ({ Component: (await import('../cuentas-web/Recuperar')).ElegirPassword }),
      ...comunes,
    },
    {
      path: '*',
      lazy: async () => ({ Component: (await import('../paginas/NoEncontrada')).NoEncontrada }),
      ...comunes,
    },
  ];
}

export interface EntradaMenu {
  ruta: string;
  titulo: string;
  seccion?: SeccionMenu;
  icono?: NombreIcono;
}

/** HU-75 (DC-79): ¿el usuario tiene el módulo? Sin módulo, la pantalla es de todos los del rol. */
export function tieneModulo(modulos: readonly Modulo[] | undefined, modulo: Modulo | undefined): boolean {
  return !modulo || (modulos ?? []).includes(modulo);
}

/**
 * Menú generado desde la tabla, filtrado por rol y por los módulos activos (HU-75): solo muestra pantallas que
 * existen y que el usuario puede abrir.
 */
export function entradasDeMenu(
  rutas: RouteObject[],
  rol: Rol,
  base = '',
  conModulo = true,
  modulos?: readonly Modulo[],
): EntradaMenu[] {
  return rutas.flatMap((ruta) => {
    const camino = ruta.path ? `${base.replace(/\/$/, '')}/${ruta.path.replace(/^\//, '')}` : base || '/';
    const manejo = ruta.handle as Manejo | undefined;
    const visible =
      manejo?.menu &&
      (!manejo.roles || manejo.roles.includes(rol)) &&
      (conModulo || !manejo.conModulo) &&
      (modulos === undefined || tieneModulo(modulos, manejo.modulo));
    const propia = visible ? [{ ruta: camino, titulo: manejo.titulo, seccion: manejo.seccion, icono: manejo.icono }] : [];
    return [...propia, ...entradasDeMenu(ruta.children ?? [], rol, camino, conModulo, modulos)];
  });
}
