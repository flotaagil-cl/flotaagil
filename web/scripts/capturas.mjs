// Capturas de evidencia a 390 y 1440 px (CLAUDE.md, «Informes y evidencias»).
//
// Uso:  npm run capturas -- HU-31 HU-36     (sin argumentos: todas las HU de PANTALLAS)
//
// Necesita el web en CAPTURAS_URL (por defecto http://localhost:5173), el backend con `datos_demo`
// y la clave de los usuarios demo en DATOS_DEMO_PASSWORD. Las pantallas del pasajero entran con
// CAPTURAS_PASAJERO_EMAIL y CAPTURAS_PASAJERO_PASSWORD: una cuenta sintética con clave temporal, que se
// invalida al terminar. Las claves no se imprimen ni se guardan.
// Usa el Edge instalado (CAPTURAS_CANAL=chrome para Chrome): no descarga navegadores.
// Guarda docs/evidencias/HU-xx/<nombre>-390.png y <nombre>-1440.png. Solo datos sintéticos: no capturar
// pantallas que muestren una contraseña temporal sin invalidarla después.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCIAS = join(RAIZ, 'docs', 'evidencias');
const URL_BASE = process.env.CAPTURAS_URL ?? 'http://localhost:5173';
const EMPRESA = 'transportes-andes';
const PORTAL = `/solicitar/${EMPRESA}`;
// HU-63: alerta de llegada de un viaje sintético con conductor (se envía al cerrar la transacción).
const LLEGADA = [
  'from django.db import transaction',
  'from apps.chat.servicios import alertar_llegada',
  'from apps.reservas.models import Viaje',
  `v = Viaje.objects.filter(empresa__slug="${EMPRESA}", conductor__isnull=False).order_by("pk").first()`,
  'with transaction.atomic(): alertar_llegada(v)',
].join('\n');
// HU-63: el despacho escribe en el hilo central de conductor1.
const MENSAJE_CENTRAL = [
  'from apps.chat.models import Conversacion',
  'from apps.chat.servicios import publicar',
  'from apps.cuentas.models import Usuario',
  `d = Usuario.objects.get(email="despacho@${EMPRESA}.example")`,
  `c = Conversacion.objects.get(tipo="CENTRAL", conductor__usuario__email="conductor1@${EMPRESA}.example")`,
  'publicar(d, c, "Tu próximo pasajero espera en la puerta 3.")',
].join('\n');

const ANCHOS = [
  { sufijo: '390', opciones: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  { sufijo: '1440', opciones: { viewport: { width: 1440, height: 900 } } },
];

/**
 * Pantallas por HU. `sesion`: alias del usuario demo (admin, despacho, convenio), 'pasajero' o null sin sesión.
 * `destino`: ruta a la que debe llegar (por defecto, la misma `ruta`); si termina en otra, la captura falla.
 * `accion`: lo que se hace en la página antes de capturar (abrir un diálogo, por ejemplo).
 */
/** HU-76: llena un viaje en la ciudad en «Pedir traslado» (en el celular el formulario ya está en su pantalla). */
async function viajeEnLaCiudad(pagina) {
  await pagina.getByLabel('Origen').fill('Av. Providencia 1208, Providencia');
  await pagina.getByLabel('Origen').press('Escape');
  await pagina.getByLabel('Destino').fill('Plaza de Armas, Santiago');
  await pagina.getByLabel('Destino').press('Escape');
}

/** HU-47: llena el viaje y llega a «Quién viaja» con los datos de quien pide. */
async function quienViajaConvenio(pagina) {
  await pagina.getByRole('tab', { name: 'En la ciudad' }).click();
  await pagina.getByLabel('Origen').fill('Av. Providencia 1208, Providencia');
  await pagina.getByLabel('Destino').fill('Plaza de Armas, Santiago');
  await pagina.getByRole('button', { name: 'Siguiente: quién viaja' }).click();
  await pagina.getByRole('heading', { name: 'Quién viaja' }).waitFor();
  await pagina.getByLabel('Tu nombre').fill('Clara Cliente');
  await pagina.getByLabel('Tu teléfono').fill('+56900008001');
}

/** CC-27: ingresa en la app del conductor y espera el Inicio (y el logo, si la empresa tiene). */
async function ingresarEnLaApp(pagina, correo, conLogo) {
  // La sesión de la captura anterior queda en el navegador: se parte de cero.
  await pagina.evaluate(() => localStorage.clear());
  await pagina.reload();
  await pagina.getByLabel('Correo').fill(correo);
  await pagina.getByLabel('Contraseña', { exact: true }).fill(process.env.DATOS_DEMO_PASSWORD ?? '');
  await pagina.getByRole('button', { name: 'Ingresar' }).click();
  await pagina.getByRole('heading', { name: /Hola|ubicación|Consentimiento|contraseña/i }).first().waitFor();
  if (conLogo) await pagina.getByRole('img', { name: /^Logo de/ }).waitFor();
}

/** HU-71: escribe en un campo de dirección y elige la primera sugerencia. */
async function elegirDireccion(pagina, campo, texto) {
  const entrada = pagina.getByRole('combobox', { name: campo });
  await entrada.pressSequentially(texto, { delay: 40 });
  await pagina.getByRole('option').first().waitFor({ timeout: 20000 });
  await pagina.getByRole('option').first().click();
}

/** HU-71: espera el encuadre: los dos pines dentro del mapa y todas las teselas cargadas (si no, falla). */
async function mapaEncuadrado(pagina) {
  await pagina.waitForFunction(
    () => {
      const mapa = document.querySelector('.leaflet-container')?.getBoundingClientRect();
      const pines = [...document.querySelectorAll('.leaflet-marker-icon')].map((p) => p.getBoundingClientRect());
      const dentro = (r) => r.left >= mapa.left && r.right <= mapa.right && r.top >= mapa.top && r.bottom <= mapa.bottom;
      return Boolean(mapa) && pines.length === 2 && pines.every(dentro) && !document.querySelector('.leaflet-zoom-anim .leaflet-zoom-animated.leaflet-zoom-anim') && !document.querySelector('.leaflet-tile:not(.leaflet-tile-loaded)');
    },
    null,
    { timeout: 20000 },
  );
  await pagina.waitForTimeout(1200); // fin de la animación y del fundido de las teselas
}

/** HU-71: elige origen y destino y espera el mapa encuadrado. */
async function puntosEnElMapa(pagina, origen = 'Origen', destino = 'Destino') {
  await elegirDireccion(pagina, origen, 'Avenida Providencia 1208');
  await elegirDireccion(pagina, destino, 'Plaza de Armas Santiago');
  await pagina.locator('.leaflet-marker-icon[title="Destino"]').waitFor({ state: 'attached', timeout: 20000 });
  await mapaEncuadrado(pagina);
}

/** Editar reserva: los datos de solo lectura del pasajero quedan dentro de su tarjeta (si no, falla). */
async function pasajeroDentroDeSuTarjeta(pagina) {
  const sobra = await pagina.evaluate(() => {
    const tarjeta = [...document.querySelectorAll('form fieldset')].find((f) => f.querySelector('legend')?.textContent === 'Pasajero');
    // La caja puede quedar con ancho casi cero: se mide el texto de cada dato.
    const textos = [...tarjeta.querySelectorAll('dt, dd')].map((nodo) => {
      const rango = document.createRange();
      rango.selectNodeContents(nodo);
      return rango.getBoundingClientRect().right;
    });
    return Math.round(Math.max(...textos) - tarjeta.getBoundingClientRect().right);
  });
  if (sobra > 0) throw new Error(`Los datos del pasajero se salen ${sobra} px de su tarjeta.`);
}

const PANTALLAS = {
  'HU-31': [{ nombre: 'panel-caja', ruta: '/caja', sesion: 'admin' }],
  'HU-32': [{ nombre: 'panel-reserva-contingencia', ruta: '/reservas/contingencia', sesion: 'despacho' }],
  'HU-33': [
    { nombre: 'ingresar-panel', ruta: '/login', sesion: null },
    { nombre: 'portal-ingresar', ruta: `${PORTAL}/ingresar`, sesion: null },
  ],
  'HU-34': [
    { nombre: 'portal-registro-empresa', ruta: `${PORTAL}/registro-empresa`, sesion: null },
    { nombre: 'panel-convenios', ruta: '/convenios', sesion: 'admin' },
    { nombre: 'mi-convenio', ruta: '/mi-convenio', sesion: 'convenio' },
  ],
  'HU-35': [{ nombre: 'portal-crear-cuenta', ruta: `${PORTAL}/cuenta`, sesion: null }],
  'HU-36': [{ nombre: 'panel-usuarios', ruta: '/usuarios', sesion: 'admin' }],
  // La raíz del portal lleva a «Ingresar» desde CC-18; el marco y los tokens se ven en la página de privacidad.
  'HU-37': [{ nombre: 'portal-marco-privacidad', ruta: `${PORTAL}/privacidad`, sesion: null }],
  'HU-40': [{ nombre: 'pedir-sin-sesion', ruta: '/pedir', sesion: null, destino: /\/(login|solicitar\/[^/]+\/ingresar)/ }],
  // HU-50 (CC-22): taxi-pacifico no tiene el módulo de cuentas; transportes-andes sí.
  'HU-50': [
    { nombre: 'portal-sin-modulo-cuenta', ruta: '/solicitar/taxi-pacifico/cuenta', sesion: null },
    { nombre: 'panel-inicio-sin-modulo', ruta: '/', sesion: 'admin@taxi-pacifico.example' },
  ],
  // HU-51 (CC-22): reserva pública. Los enlaces de confirmación (uno por ancho) vienen en CAPTURAS_TOKEN_390 y
  // CAPTURAS_TOKEN_1440: son de reservas sintéticas creadas para la captura.
  'HU-51': [
    { nombre: 'reserva-publica', ruta: '/solicitar/taxi-pacifico', sesion: null },
    {
      nombre: 'reserva-tus-datos',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByLabel('Origen').fill('Av. Providencia 1208, Providencia');
        await pagina.getByLabel('Destino').fill('Plaza de Armas, Santiago');
        await pagina.getByRole('button', { name: 'Pedir mi traslado' }).click();
        await pagina.getByRole('heading', { name: 'Tus datos' }).waitFor();
      },
    },
    {
      nombre: 'reserva-confirmada',
      ruta: (sufijo) => `/solicitar/taxi-pacifico/confirmar/${process.env[`CAPTURAS_TOKEN_${sufijo}`] ?? 'falta-token'}`,
      sesion: null,
      destino: /\/confirmar\//,
      accion: async (pagina) => {
        await pagina.getByRole('heading', { name: 'Reserva confirmada' }).waitFor();
      },
    },
  ],
  // HU-52 (CC-22): reservas «Sin confirmar» en el panel de taxi-pacifico. CAPTURAS_VIAJE: una pendiente vencida.
  'HU-52': [
    {
      nombre: 'panel-sin-confirmar-listado',
      ruta: '/reservas?sin_confirmar=true&desde=',
      sesion: 'admin@taxi-pacifico.example',
      destino: /^\/reservas$/,
    },
    {
      nombre: 'panel-sin-confirmar-detalle',
      ruta: () => `/reservas/${process.env.CAPTURAS_VIAJE ?? '0'}`,
      sesion: 'admin@taxi-pacifico.example',
      destino: /^\/reservas\/\d+$/,
    },
  ],
  // HU-74 (CC-24): acceso del conductor a la app. CAPTURAS_CONDUCTOR: un conductor de transportes-andes. La temporal
  // del alta no se captura (se mostraría una contraseña). Las de la app (app-*) se corren con CAPTURAS_URL en la app
  // y CAPTURAS_SOLO=app-cambiar-contrasena.
  'HU-74': [
    { nombre: 'panel-conductores-acceso', ruta: '/conductores', sesion: 'admin' },
    {
      nombre: 'panel-conductor-acceso-app',
      ruta: () => `/conductores/${process.env.CAPTURAS_CONDUCTOR ?? '0'}`,
      sesion: 'admin',
      destino: /^\/conductores\/\d+$/,
    },
    {
      nombre: 'panel-cambiar-correo',
      ruta: () => `/conductores/${process.env.CAPTURAS_CONDUCTOR ?? '0'}`,
      sesion: 'admin',
      destino: /^\/conductores\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: 'Cambiar correo' }).click();
        await pagina.getByRole('form', { name: 'Cambiar correo de acceso' }).waitFor();
      },
    },
    {
      nombre: 'app-menu-contrasena',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: 'Contraseña', exact: true }).waitFor();
      },
    },
    {
      nombre: 'app-cambiar-contrasena',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: 'Contraseña', exact: true }).click();
        await pagina.getByRole('heading', { name: 'Cambiar contraseña' }).waitFor();
      },
    },
  ],
  // HU-75 (CC-24): módulos del despachador. Para «panel-despachador-menu-reducido», antes deja en Usuarios al despachador
  // demo con Mapa, Reservas y Reportes (y al terminar vuelve a marcarle los cinco del despachador).
  'HU-75': [
    {
      nombre: 'panel-usuarios-modulos',
      ruta: '/usuarios',
      sesion: 'admin',
      accion: async (pagina) => {
        const fila = pagina.getByRole('row').filter({ hasText: `despacho@${EMPRESA}.example` });
        await fila.getByRole('button', { name: 'Editar' }).click();
        await pagina.getByRole('group', { name: 'Módulos' }).waitFor();
      },
    },
    { nombre: 'panel-despachador-menu-reducido', ruta: '/', sesion: 'despacho' },
  ],
  // HU-72 (CC-23): clave del convenio en la ficha (solo el administrador; la clave nunca se muestra).
  // CAPTURAS_CONVENIO_CLAVE: un convenio aprobado sin cuenta de taxi-pacifico.
  'HU-72': [
    {
      nombre: 'panel-convenio-clave',
      ruta: () => `/convenios/${process.env.CAPTURAS_CONVENIO_CLAVE ?? '0'}`,
      sesion: 'admin@taxi-pacifico.example',
      destino: /^\/convenios\/\d+$/,
    },
    {
      nombre: 'panel-regenerar-clave',
      ruta: () => `/convenios/${process.env.CAPTURAS_CONVENIO_CLAVE ?? '0'}`,
      sesion: 'admin@taxi-pacifico.example',
      destino: /^\/convenios\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: 'Regenerar clave' }).click();
        await pagina.getByRole('alertdialog').waitFor();
      },
    },
  ],
  // HU-46: la cuenta del convenio (transportes-andes, con el módulo) con el marco del portal.
  'HU-46': [
    { nombre: 'mi-convenio-pedir', ruta: '/mi-convenio', sesion: 'convenio' },
    {
      nombre: 'mi-convenio-quien-viaja',
      ruta: '/mi-convenio',
      sesion: 'convenio',
      accion: async (pagina) => {
        await pagina.getByRole('tab', { name: 'En la ciudad' }).click();
        await pagina.getByLabel('Origen').fill('Av. Providencia 1208, Providencia');
        await pagina.getByLabel('Destino').fill('Plaza de Armas, Santiago');
        await pagina.getByRole('button', { name: 'Siguiente: quién viaja' }).click();
        await pagina.getByRole('heading', { name: 'Quién viaja' }).waitFor();
        await pagina.getByLabel('Tu nombre').fill('Clara Cliente');
        await pagina.getByLabel('Tu teléfono').fill('+56900008001');
      },
    },
    { nombre: 'mi-convenio-viajes', ruta: '/mi-convenio/viajes', sesion: 'convenio' },
  ],
  // HU-47 (CC-25): Mi convenio pide para el equipo (otra persona, acompañantes, mismo vehículo o separados).
  'HU-47': [
    {
      nombre: 'mi-convenio-otra-persona',
      ruta: '/mi-convenio',
      sesion: 'convenio',
      accion: async (pagina) => {
        await quienViajaConvenio(pagina);
        await pagina.getByRole('radio', { name: 'Para otra persona' }).click();
        const pasajero = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Pasajero', exact: true }) });
        await pasajero.getByLabel('Nombre y apellido').fill('Inés Invitada');
        await pasajero.getByLabel('Cargo').fill('Gerente de operaciones');
        await pasajero.getByLabel('Teléfono').fill('+56900008010');
        await pagina.getByRole('radio', { name: 'Acompañado' }).click();
        const acompanante = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Acompañante 1' }) });
        await acompanante.getByLabel('Nombre y apellido').fill('Ana Acompañante');
        await acompanante.getByLabel('Cargo').fill('Analista');
        await pagina.getByRole('checkbox', { name: /Declaro que informé/ }).check();
      },
    },
    {
      nombre: 'mi-convenio-separados',
      ruta: '/mi-convenio',
      sesion: 'convenio',
      accion: async (pagina) => {
        await quienViajaConvenio(pagina);
        await pagina.getByRole('radio', { name: 'Acompañado' }).click();
        await pagina.getByRole('radio', { name: 'Vehículos separados' }).click();
        const acompanante = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Acompañante 1' }) });
        await acompanante.getByLabel('Nombre y apellido').fill('Ana Acompañante');
        await acompanante.getByLabel('Cargo').fill('Analista');
        await acompanante.getByLabel('Teléfono').fill('+56900008021');
        await pagina.getByRole('checkbox', { name: /Declaro que informé/ }).check();
      },
    },
    {
      nombre: 'mi-convenio-recibidos',
      ruta: '/mi-convenio',
      sesion: 'convenio',
      accion: async (pagina) => {
        await quienViajaConvenio(pagina);
        await pagina.getByRole('radio', { name: 'Acompañado' }).click();
        await pagina.getByRole('radio', { name: 'Vehículos separados' }).click();
        const acompanante = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Acompañante 1' }) });
        await acompanante.getByLabel('Nombre y apellido').fill('Ana Acompañante');
        await acompanante.getByLabel('Cargo').fill('Analista');
        await acompanante.getByLabel('Teléfono').fill('+56900008021');
        await pagina.getByRole('checkbox', { name: /Declaro que informé/ }).check();
        await pagina.getByRole('button', { name: 'Confirmar pedido' }).click();
        await pagina.getByRole('heading', { name: /Recibimos 2 viajes/ }).waitFor();
      },
    },
  ],
  // HU-49: el servidor falla después de que el portal guardó los números de la central (respuesta simulada).
  'HU-49': [
    {
      nombre: 'portal-error-central',
      ruta: PORTAL,
      sesion: null,
      accion: async (pagina) => {
        await pagina.route(`**/api/portal/${EMPRESA}/`, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"Error."}' }));
        await pagina.reload();
        await pagina.getByRole('heading', { name: 'El servidor tuvo un error' }).waitFor();
      },
    },
    { nombre: 'portal-no-encontrada', ruta: '/solicitar/no-existe', sesion: null },
  ],
  // HU-73 (CC-23): reserva de convenio con correo + clave en el portal base (taxi-pacifico, sin el módulo).
  // CAPTURAS_CLAVE_CONVENIO: la clave sintética de un convenio aprobado (no se imprime ni se captura escrita);
  // CAPTURAS_VIAJE_GRUPO: un viaje de una solicitud en vehículos separados.
  'HU-73': [
    {
      nombre: 'portal-quien-pide',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByRole('radio', { name: 'Empresa con convenio' }).click();
        await pagina.getByLabel('Clave del convenio').waitFor();
      },
    },
    {
      nombre: 'portal-quien-viaja',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByRole('radio', { name: 'Empresa con convenio' }).click();
        await pagina.getByLabel('Correo de la empresa').fill('ana@minera.example');
        await pagina.getByLabel('Clave del convenio').fill(process.env.CAPTURAS_CLAVE_CONVENIO ?? '');
        await pagina.getByRole('button', { name: 'Continuar' }).click();
        await pagina.getByLabel('Origen').fill('Av. Providencia 1208, Providencia');
        await pagina.getByLabel('Destino').fill('Plaza de Armas, Santiago');
        await pagina.getByRole('button', { name: 'Siguiente: quién viaja' }).click();
        await pagina.getByRole('heading', { name: 'Quién viaja' }).waitFor();
        await pagina.getByRole('radio', { name: 'Acompañado' }).click();
        await pagina.getByRole('radio', { name: 'Vehículos separados' }).click();
      },
    },
    {
      nombre: 'panel-reserva-grupo',
      ruta: () => `/reservas/${process.env.CAPTURAS_VIAJE_GRUPO ?? '0'}`,
      sesion: 'despacho@taxi-pacifico.example',
      destino: /^\/reservas\/\d+$/,
    },
  ],
  // HU-53 (CC-22): solicitud pública de convenio y su revisión por el despachador. CAPTURAS_CONVENIO: una en revisión.
  'HU-53': [
    { nombre: 'portal-solicitud-convenio', ruta: '/solicitar/taxi-pacifico/convenio', sesion: null },
    {
      nombre: 'panel-aprobar-convenio',
      ruta: () => `/convenios/${process.env.CAPTURAS_CONVENIO ?? '0'}`,
      sesion: 'despacho@taxi-pacifico.example',
      destino: /^\/convenios\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: 'Aprobar' }).click();
        await pagina.getByLabel(/Correos autorizados/).waitFor();
      },
    },
  ],
  // HU-54 (CC-22): reserva con el RUT de un convenio aprobado (Constructora Sintetica, 76123456-0) desde un correo no
  // autorizado, y la página donde el contacto del convenio decide.
  'HU-54': [
    {
      nombre: 'reserva-espera-autorizacion',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByLabel('Origen').fill('Av. Vitacura 2939, Las Condes');
        await pagina.getByLabel('Destino').fill('Plaza de Armas, Santiago');
        await pagina.getByRole('button', { name: 'Pedir mi traslado' }).click();
        await pagina.getByLabel('Nombre y apellido').fill('Pablo Sintético');
        await pagina.getByLabel('Correo', { exact: true }).fill(`pablo.${Date.now()}@correo.example`);
        await pagina.getByLabel('Teléfono de contacto').fill('+56900009801');
        await pagina.getByRole('checkbox', { name: '¿Es una empresa?' }).check();
        await pagina.getByLabel('Razón social').fill('Constructora Sintetica Ltda.');
        await pagina.getByLabel('RUT de la empresa').fill('76123456-0');
        await pagina.getByLabel('Persona de contacto').fill('Carla Contacto');
        await pagina.getByRole('checkbox', { name: /aviso de privacidad/ }).check();
        await pagina.getByRole('button', { name: 'Enviar solicitud' }).click();
        await pagina.getByRole('heading', { name: /espera la autorización/ }).waitFor();
      },
    },
    { nombre: 'autorizar-reserva', ruta: '/solicitar/taxi-pacifico/autorizar/enlace-de-ejemplo', sesion: null, destino: /\/autorizar\// },
  ],
  // HU-55 (CC-22): Llamar y Abrir en WhatsApp en el detalle de una reserva. CAPTURAS_VIAJE: una con teléfono.
  'HU-55': [
    {
      nombre: 'panel-contacto-pasajero',
      ruta: () => `/reservas/${process.env.CAPTURAS_VIAJE ?? '0'}`,
      sesion: 'despacho',
      destino: /^\/reservas\/\d+$/,
    },
  ],
  // HU-56 (CC-22): encuesta del correo (antes de responder) y el color del vehículo para el aviso de conductor.
  'HU-56': [
    { nombre: 'encuesta-correo', ruta: '/solicitar/taxi-pacifico/encuesta/enlace-de-ejemplo', sesion: null, destino: /\/encuesta\// },
    { nombre: 'panel-vehiculo-color', ruta: '/vehiculos/nuevo', sesion: 'admin@taxi-pacifico.example' },
  ],
  // HU-57 (CC-20): el panel con el sistema visual del portal. Se corre con CAPTURAS_PREFIJO=antes- sobre main.
  'HU-57': [
    { nombre: 'panel-inicio', ruta: '/', sesion: 'admin' },
    { nombre: 'panel-reservas', ruta: '/reservas', sesion: 'admin' },
    { nombre: 'panel-reserva', ruta: '/reservas/5', sesion: 'admin' },
    { nombre: 'panel-nueva-reserva', ruta: '/reservas/nueva', sesion: 'despacho' },
    { nombre: 'panel-mapa', ruta: '/mapa', sesion: 'despacho' },
    { nombre: 'panel-vehiculos', ruta: '/vehiculos', sesion: 'admin' },
    { nombre: 'panel-conductores', ruta: '/conductores', sesion: 'admin' },
    { nombre: 'panel-conversaciones', ruta: '/conversaciones', sesion: 'despacho' },
    { nombre: 'panel-reportes', ruta: '/reportes', sesion: 'admin' },
    { nombre: 'panel-usuarios', ruta: '/usuarios', sesion: 'admin' },
    { nombre: 'panel-caja', ruta: '/caja', sesion: 'admin' },
    { nombre: 'panel-convenios', ruta: '/convenios', sesion: 'admin' },
  ],
  // HU-58 (CC-20): portal restante con el sistema visual (antes con CAPTURAS_PREFIJO=antes-).
  'HU-58': [
    { nombre: 'portal-registro-empresa', ruta: '/solicitar/transportes-andes/registro-empresa', sesion: null },
    { nombre: 'portal-privacidad', ruta: '/solicitar/transportes-andes/privacidad', sesion: null },
    { nombre: 'mi-convenio', ruta: '/mi-convenio', sesion: 'convenio' },
  ],
  // HU-59 (CC-20): la app del conductor. Se corre con CAPTURAS_URL apuntando al servidor de la app (npx vite en app/).
  'HU-59': [
    { nombre: 'app-ingresar', ruta: '/', sesion: null },
    {
      nombre: 'app-inicio',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByLabel('Correo').fill('conductor1@transportes-andes.example');
        await pagina.getByLabel('Contraseña', { exact: true }).fill(process.env.DATOS_DEMO_PASSWORD ?? '');
        await pagina.getByRole('button', { name: 'Ingresar' }).click();
        await pagina.getByRole('heading', { name: /Hola|ubicación|Consentimiento|contraseña/i }).first().waitFor();
      },
    },
    // Con datos preparados para conductor1 (asignación pendiente o viaje en curso), ver la nota de HU-59.
    {
      nombre: 'app-viaje-asignado',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('heading', { name: 'Nuevo viaje asignado' }).waitFor();
      },
    },
    {
      nombre: 'app-viaje-en-curso',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByText(/Navegar/).first().waitFor();
      },
    },
    {
      nombre: 'app-mi-turno',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: 'Mi turno' }).click();
        await pagina.getByRole('heading', { name: 'Mi turno' }).waitFor();
      },
    },
  ],
  // HU-61 y HU-62 (CC-19): chat de trabajo con los mensajes sintéticos de datos_demo. Las de la app se corren con
  // CAPTURAS_URL en el servidor de la app y CAPTURAS_SOLO=app-chat,app-chat-central.
  'HU-61': [
    { nombre: 'panel-chat', ruta: '/chat', sesion: 'despacho' },
    {
      nombre: 'panel-chat-central',
      ruta: '/chat',
      sesion: 'despacho',
      destino: /^\/chat\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('link', { name: /Conductor · .*Llegué/ }).first().click();
        await pagina.getByRole('list', { name: 'Mensajes' }).waitFor();
      },
    },
    {
      nombre: 'app-chat',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: /^Chat/ }).click();
        await pagina.getByRole('heading', { name: 'Chat' }).waitFor();
      },
    },
    {
      nombre: 'app-chat-central',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: /^Chat/ }).click();
        await pagina.getByRole('button', { name: /^Central/ }).click();
        await pagina.getByRole('group', { name: 'Respuestas rápidas' }).waitFor();
      },
    },
  ],
  'HU-62': [
    {
      nombre: 'panel-chat-grupo',
      ruta: '/chat',
      sesion: 'despacho',
      destino: /^\/chat\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('link', { name: /Turno noche/ }).click();
        await pagina.getByRole('button', { name: 'Gestionar grupo' }).click();
        await pagina.getByRole('dialog', { name: 'Gestionar grupo' }).getByRole('list').waitFor();
      },
    },
    {
      nombre: 'panel-chat-nuevo-grupo',
      ruta: '/chat',
      sesion: 'despacho',
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: 'Nuevo grupo' }).click();
        await pagina.getByRole('dialog', { name: 'Nuevo grupo' }).getByRole('checkbox').first().waitFor();
      },
    },
    { nombre: 'panel-chat-moderacion', ruta: '/chat/moderacion', sesion: 'admin' },
  ],
  // HU-63 (CC-19): la llegada se dispara en el backend (docker compose) mientras el panel escucha /ws/chat/.
  'HU-63': [
    {
      nombre: 'panel-alerta-llegada',
      ruta: '/',
      sesion: 'despacho',
      accion: async (pagina) => {
        await pagina.waitForTimeout(1500);
        execFileSync('docker', ['compose', '-f', '../infra/docker-compose.dev.yml', 'exec', '-T', 'backend', 'python', 'manage.py', 'shell', '-c', LLEGADA]);
        await pagina.getByRole('status', { name: 'Llegadas al origen' }).waitFor();
      },
    },
    { nombre: 'panel-chat-no-leidos', ruta: '/chat', sesion: 'admin' },
    // En la app (CAPTURAS_URL del servidor de la app): el despacho escribe a conductor1 mientras está en el inicio.
    {
      nombre: 'app-aviso-chat',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: /^Chat/ }).waitFor();
        await pagina.waitForTimeout(1500);
        execFileSync('docker', ['compose', '-f', '../infra/docker-compose.dev.yml', 'exec', '-T', 'backend', 'python', 'manage.py', 'shell', '-c', MENSAJE_CENTRAL]);
        await pagina.getByText(/Nuevo mensaje de Central/).waitFor();
      },
    },
  ],
  // HU-64 (CC-19): activación por correo. Las cuentas sintéticas se crean en el backend (clave de los usuarios demo).
  'HU-64': [
    { nombre: 'portal-crear-cuenta', ruta: `${PORTAL}/cuenta`, sesion: null },
    {
      nombre: 'portal-activa-tu-cuenta',
      ruta: `${PORTAL}/activar`,
      sesion: null,
      accion: async (pagina) => {
        tokenHU64();
        await pagina.getByLabel('Correo').fill('pendiente-hu64@correo.example');
        await pagina.getByLabel('Contraseña', { exact: true }).fill(process.env.DATOS_DEMO_PASSWORD ?? '');
        await pagina.getByRole('button', { name: 'Continuar' }).click();
        await pagina.getByRole('list', { name: 'Activación de tu cuenta' }).waitFor();
      },
    },
    {
      nombre: 'portal-cuenta-activada',
      ruta: () => `${PORTAL}/activar/${tokenHU64()}`,
      sesion: null,
      destino: /\/activar\//,
      accion: async (pagina) => {
        await pagina.getByRole('heading', { name: '¡Tu cuenta está activa!' }).waitFor();
      },
    },
    { nombre: 'portal-enlace-invalido', ruta: `${PORTAL}/activar/enlace-de-ejemplo`, sesion: null, destino: /\/activar\// },
    { nombre: 'mi-perfil-telefono', ruta: '/mi-perfil', sesion: 'activa-hu64@correo.example' },
  ],
  // HU-65 (CC-19): «Tu viaje» con los avisos (Web Push o correo) y la casilla de «Mi perfil», con la cuenta de HU-64.
  'HU-65': [
    { nombre: 'tu-viaje-avisos', ruta: () => `/mis-viajes/${viajeHU65()}`, sesion: 'activa-hu64@correo.example' },
    { nombre: 'mi-perfil-avisos', ruta: '/mi-perfil', sesion: 'activa-hu64@correo.example' },
    { nombre: 'portal-crear-cuenta-avisos', ruta: `${PORTAL}/cuenta`, sesion: null },
  ],
  // HU-66 (CC-19): chat con el conductor, soporte y lectura auditada de la central (viaje de la cuenta de HU-64).
  'HU-66': [
    { nombre: 'tu-viaje-chat', ruta: () => `/mis-viajes/${viajeHU66()}`, sesion: 'activa-hu64@correo.example' },
    { nombre: 'portal-soporte', ruta: '/soporte', sesion: 'activa-hu64@correo.example' },
    {
      nombre: 'panel-lectura-chat',
      ruta: () => `/reservas/${viajeHU66()}`,
      sesion: 'despacho',
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: 'Ver chat con el pasajero' }).click();
        await pagina.getByRole('dialog', { name: 'Chat del viaje (solo lectura)' }).getByRole('list').waitFor();
      },
    },
  ],
  // HU-67 (CC-19): el historial de WhatsApp en solo lectura (mensajes sintéticos de datos_demo).
  'HU-67': [
    { nombre: 'panel-historial-whatsapp', ruta: '/conversaciones', sesion: 'despacho' },
    {
      nombre: 'panel-historial-whatsapp-hilo',
      ruta: '/conversaciones',
      sesion: 'despacho',
      destino: /^\/conversaciones\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('table', { name: 'Historial de WhatsApp' }).getByRole('link').first().click();
        await pagina.getByRole('list', { name: 'Mensajes' }).waitFor();
      },
    },
  ],
  // HU-69: vuelos en el panel (datos de vuelosHU69) y en la app (CAPTURAS_URL de la app y CAPTURAS_SOLO=app-vuelo).
  'HU-69': [
    { nombre: 'panel-reservas-vuelos', ruta: () => (vuelosHU69(), '/reservas'), sesion: 'despacho' },
    { nombre: 'panel-vuelos-de-hoy', ruta: () => (vuelosHU69(), '/vuelos-de-hoy'), sesion: 'despacho' },
    { nombre: 'panel-detalle-vuelo-demorado', ruta: () => `/reservas/${vuelosHU69().demorado}`, sesion: 'despacho' },
    { nombre: 'panel-detalle-vuelo-cancelado', ruta: () => `/reservas/${vuelosHU69().cancelado}`, sesion: 'despacho' },
    { nombre: 'panel-detalle-salida', ruta: () => `/reservas/${vuelosHU69().salida}`, sesion: 'despacho' },
    {
      nombre: 'panel-nueva-reserva-salida',
      ruta: '/reservas/nueva',
      sesion: 'despacho',
      accion: async (pagina) => {
        await pagina.getByRole('radio', { name: 'Hacia el aeropuerto' }).check();
        await pagina.getByLabel('Número de vuelo (opcional)').fill('LA 601');
        // DC-70: hora y tipo del vuelo de salida, como en el portal (mañana a las 18:00, sintético).
        const manana = new Date(Date.now() + 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
        await pagina.getByLabel('Hora de salida').fill(`${manana}T18:00`);
        await pagina.getByLabel('Nacional', { exact: true }).check();
      },
    },
    {
      nombre: 'portal-publico-al-aeropuerto',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByRole('tab', { name: /Al aeropuerto/ }).click();
        await pagina.getByLabel('Número de vuelo (opcional)').fill('LA 601');
      },
    },
    {
      nombre: 'portal-cuenta-al-aeropuerto',
      ruta: '/pedir/al-aeropuerto',
      sesion: 'activa-hu64@correo.example',
      accion: async (pagina) => {
        await pagina.getByLabel('Número de vuelo (opcional)').fill('LA 601');
      },
    },
    {
      nombre: 'app-vuelo',
      ruta: () => (vuelosHU69(), '/'),
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByText(/Vuelo H2290/).waitFor();
      },
    },
  ],
  // HU-70 (DC-71): mapa del panel con OpenStreetMap (web/.env con VITE_MAPA_PROVEEDOR=osm y conexión a internet).
  'HU-70': [
    {
      nombre: 'panel-mapa-osm',
      ruta: '/mapa',
      sesion: 'despacho',
      accion: async (pagina) => {
        await pagina.locator('.leaflet-tile-loaded').first().waitFor({ timeout: 30000 });
        await pagina.getByText('OpenStreetMap').first().waitFor();
        await pagina.waitForTimeout(1500); // que terminen de pintarse las teselas a la vista
      },
    },
  ],
  // HU-71 (DC-72): sugerencias de direcciones abiertas (backend con SUGERIDOR_DIRECCIONES=photon e internet).
  'HU-71': [
    // HU-71 (mapa): CAPTURAS_SOLO con los nombres «mapa-*». CAPTURAS_VIAJE: una reserva editable de transportes-andes.
    {
      nombre: 'mapa-pedir',
      ruta: '/pedir/en-la-ciudad',
      sesion: 'pasajero',
      accion: (pagina) => puntosEnElMapa(pagina),
    },
    {
      nombre: 'mapa-reserva-sin-cuenta',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByRole('tab', { name: 'En la ciudad' }).click();
        await puntosEnElMapa(pagina);
      },
    },
    {
      nombre: 'mapa-convenio-sin-cuenta',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        // La clave del convenio demo no queda a la vista: la pantalla siguiente solo muestra el pase.
        await pagina.getByRole('radio', { name: 'Empresa con convenio' }).click();
        await pagina.getByLabel('Correo de la empresa').fill('convenio@taxi-pacifico.example');
        await pagina.getByLabel('Clave del convenio').fill(process.env.DATOS_DEMO_PASSWORD ?? '');
        await pagina.getByRole('button', { name: 'Continuar' }).click();
        await pagina.getByRole('tab', { name: 'En la ciudad' }).click();
        await puntosEnElMapa(pagina);
      },
    },
    {
      nombre: 'mapa-mi-convenio',
      ruta: '/mi-convenio',
      sesion: 'convenio',
      accion: async (pagina) => {
        await pagina.getByRole('tab', { name: 'En la ciudad' }).click();
        await puntosEnElMapa(pagina);
      },
    },
    {
      nombre: 'mapa-despacho-nueva',
      ruta: '/reservas/nueva',
      sesion: 'despacho',
      accion: (pagina) => puntosEnElMapa(pagina),
    },
    {
      nombre: 'mapa-despacho-editar',
      ruta: () => `/reservas/${process.env.CAPTURAS_VIAJE ?? '0'}/editar`,
      sesion: 'despacho',
      destino: /^\/reservas\/\d+\/editar$/,
      accion: async (pagina) => {
        await pasajeroDentroDeSuTarjeta(pagina);
        await mapaEncuadrado(pagina);
      },
    },
    {
      nombre: 'portal-publico-sugerencias',
      ruta: '/solicitar/taxi-pacifico',
      sesion: null,
      accion: async (pagina) => {
        await pagina.getByRole('combobox').first().pressSequentially('Avenida Providencia 12', { delay: 40 });
        await pagina.getByRole('option').first().waitFor({ timeout: 15000 });
      },
    },
    {
      nombre: 'panel-sugerencias',
      ruta: '/reservas/nueva',
      sesion: 'despacho',
      accion: async (pagina) => {
        await pagina.getByRole('combobox', { name: 'Origen' }).pressSequentially('Avenida Providencia 12', { delay: 40 });
        await pagina.getByRole('option').first().waitFor({ timeout: 15000 });
      },
    },
  ],
  // CC-27 (HU-78): pantalla Apariencia y el panel de las dos empresas demo (Índigo con logo y Tiffany sin logo).
  'HU-78': [
    { nombre: 'panel-apariencia', ruta: '/apariencia', sesion: 'admin' },
    { nombre: 'panel-inicio-indigo', ruta: '/', sesion: 'admin' },
    { nombre: 'panel-inicio-tiffany', ruta: '/', sesion: 'admin@taxi-pacifico.example' },
  ],
  // CC-27 (HU-79): el portal de las dos empresas demo: Índigo con logo (con cuentas) y Tiffany sin logo (sin cuentas).
  'HU-79': [
    { nombre: 'portal-ingresar-indigo', ruta: `${PORTAL}/ingresar`, sesion: null },
    { nombre: 'portal-registro-convenio-indigo', ruta: `${PORTAL}/registro-empresa`, sesion: null },
    { nombre: 'mi-convenio-indigo', ruta: '/mi-convenio', sesion: 'convenio' },
    { nombre: 'portal-formulario-tiffany', ruta: '/solicitar/taxi-pacifico', sesion: null },
  ],
  // CC-27 (HU-80): la app con las dos empresas demo. Con CAPTURAS_URL en el servidor de la app (puerto 5174).
  'HU-80': [
    {
      nombre: 'app-inicio-indigo',
      ruta: '/',
      sesion: null,
      accion: (pagina) => ingresarEnLaApp(pagina, 'conductor1@transportes-andes.example', true),
    },
    {
      nombre: 'app-inicio-tiffany',
      ruta: '/',
      sesion: null,
      accion: (pagina) => ingresarEnLaApp(pagina, 'conductor1@taxi-pacifico.example', false),
    },
  ],
  // CC-21 (DC-86): nombre de marca (Transportes Andes, con logo) e iniciales (Taxi Pacífico, sin logo).
  'CC-21': [
    { nombre: 'panel-apariencia-marca', ruta: '/apariencia', sesion: 'admin' },
    { nombre: 'panel-inicio-iniciales', ruta: '/', sesion: 'admin@taxi-pacifico.example' },
    { nombre: 'portal-ingresar-nombre-de-marca', ruta: `${PORTAL}/ingresar`, sesion: null },
    { nombre: 'portal-formulario-iniciales', ruta: '/solicitar/taxi-pacifico', sesion: null },
    // Las de la app: CAPTURAS_URL en el servidor de la app y CAPTURAS_SOLO=app-nombre-de-marca,app-iniciales.
    {
      nombre: 'app-nombre-de-marca',
      ruta: '/',
      sesion: null,
      accion: (pagina) => ingresarEnLaApp(pagina, 'conductor1@transportes-andes.example', true),
    },
    {
      nombre: 'app-iniciales',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarEnLaApp(pagina, 'conductor1@taxi-pacifico.example', false);
        await pagina.getByRole('img', { name: /^Iniciales de/ }).waitFor();
      },
    },
  ],
  // CC-28 (HU-84): Tarifas en el panel, con la tarifa demo de Transportes Andes (vigente y un borrador).
  'HU-84': [
    { nombre: 'tarifas-precios-fijos', ruta: '/tarifas?pestana=rutas', sesion: 'admin', destino: /^\/tarifas$/ },
    { nombre: 'tarifas-pasajero', ruta: '/tarifas?pestana=pasajero', sesion: 'admin', destino: /^\/tarifas$/ },
    {
      nombre: 'tarifas-reglas-simulador',
      ruta: '/tarifas?pestana=reglas',
      sesion: 'admin',
      destino: /^\/tarifas$/,
      accion: async (pagina) => {
        await pagina.getByRole('group', { name: 'Viajes de ejemplo' }).getByRole('button').first().click();
        await pagina.getByRole('heading', { name: 'Resultado' }).waitFor();
      },
    },
    {
      nombre: 'tarifas-editar-regla',
      ruta: '/tarifas?pestana=reglas',
      sesion: 'admin',
      destino: /^\/tarifas\/reglas\/\d+$/,
      accion: async (pagina) => {
        await pagina.getByRole('link', { name: 'Editar «Fin de semana»' }).click();
        await pagina.getByRole('heading', { name: 'Así queda' }).waitFor();
        await pagina.evaluate(() => window.scrollTo(0, 0));
      },
    },
    { nombre: 'tarifas-recargos', ruta: '/tarifas?pestana=recargos', sesion: 'admin', destino: /^\/tarifas$/ },
    { nombre: 'tarifas-zonas', ruta: '/tarifas?pestana=zonas', sesion: 'admin', destino: /^\/tarifas$/ },
    { nombre: 'tarifas-peajes', ruta: '/tarifas?pestana=peajes', sesion: 'admin', destino: /^\/tarifas$/ },
    { nombre: 'tarifas-cobro-conductor', ruta: '/tarifas?pestana=cobro', sesion: 'admin', destino: /^\/tarifas$/ },
    {
      nombre: 'tarifas-revisar-y-publicar',
      ruta: '/tarifas',
      sesion: 'admin',
      destino: /^\/tarifas$/,
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: 'Revisar y publicar' }).click();
        await pagina.getByRole('heading', { name: 'Cambios contra la vigente' }).waitFor();
      },
    },
  ],
  // CC-28 (HU-85): precio en Reservas (fijo y por calcular), bandeja de ajustes, km en el formulario, el
  // interruptor del precio al pasajero (DC-103) y «Tu viaje» con su total. Datos demo con km y un ajuste.
  'HU-85': [
    { nombre: 'reserva-precio-fijo', ruta: '/reservas/6', sesion: 'admin' },
    { nombre: 'reserva-por-calcular', ruta: '/reservas/5', sesion: 'admin' },
    { nombre: 'ajustes-por-aprobar', ruta: '/reservas/ajustes', sesion: 'admin' },
    { nombre: 'nueva-reserva-ruta', ruta: '/reservas/nueva', sesion: 'despacho' },
    { nombre: 'tarifas-precio-al-pasajero', ruta: '/tarifas?pestana=pasajero', sesion: 'admin', destino: /^\/tarifas$/ },
    { nombre: 'tu-viaje-con-precio', ruta: '/mis-viajes/9', sesion: 'pasajero' },
  ],
  // CC-28 (HU-86): la app con el cobro al finalizar (viaje demo a bordo con precio fijo) y «Mi turno». Con
  // CAPTURAS_URL en el servidor de la app (puerto 5174).
  'HU-86': [
    {
      nombre: 'app-cobro-al-finalizar',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('heading', { name: 'A cobrar' }).waitFor();
      },
    },
    {
      nombre: 'app-mi-turno-con-tarifa',
      ruta: '/',
      sesion: null,
      accion: async (pagina) => {
        await ingresarApp(pagina);
        await pagina.getByRole('button', { name: 'Mi turno' }).click();
        await pagina.getByText('Según la tarifa').waitFor();
      },
    },
  ],
  // CC-28 (HU-87): cierre de caja contra la tarifa (turno demo con un viaje con tarifa y un ajuste con motivo).
  'HU-87': [
    { nombre: 'caja-con-tarifa', ruta: '/caja', sesion: 'admin' },
    {
      nombre: 'caja-cerrar-con-tarifa',
      ruta: '/caja',
      sesion: 'admin',
      accion: async (pagina) => {
        const fila = pagina.getByRole('row').filter({ hasText: '$16.500' });
        await fila.getByRole('button', { name: 'Cerrar caja…' }).click();
        await pagina.getByRole('heading', { name: /Contra la tarifa/ }).waitFor();
      },
    },
  ],
  // CC-28 (HU-88): Traslados con detalle de cobro y el diálogo «Exportar Excel» (datos demo de noviembre).
  'HU-88': [
    { nombre: 'reportes-traslados', ruta: '/reportes?tipo=traslados&desde=2026-11-15&hasta=2026-12-02', sesion: 'admin', destino: /^\/reportes$/ },
    {
      nombre: 'reportes-exportar-excel',
      ruta: '/reportes?tipo=traslados&desde=2026-11-15&hasta=2026-12-02',
      sesion: 'admin',
      destino: /^\/reportes$/,
      accion: async (pagina) => {
        await pagina.getByRole('table', { name: 'Traslados con detalle de cobro' }).waitFor();
        await pagina.getByRole('button', { name: 'Exportar Excel' }).click();
        await pagina.getByRole('dialog', { name: 'Exportar Excel' }).waitFor();
      },
    },
    { nombre: 'reportes-liquidacion-con-tarifa', ruta: '/reportes?tipo=liquidacion&desde=2026-11-15&hasta=2026-12-02', sesion: 'admin', destino: /^\/reportes$/ },
  ],
  // DC-68 (validación de CC-19): configuración de la empresa, solo el administrador.
  'DC-68': [{ nombre: 'panel-configuracion-empresa', ruta: '/configuracion', sesion: 'admin' }],
  // HU-76 (CC-26): el pasajero con cuenta pide para otra persona y con acompañantes, sin paso nuevo.
  'HU-76': [
    {
      nombre: 'pedir-otra-persona',
      ruta: '/pedir/en-la-ciudad',
      sesion: 'pasajero',
      accion: async (pagina) => {
        await viajeEnLaCiudad(pagina);
        await pagina.getByRole('radio', { name: 'Para otra persona' }).click();
        const quien = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Quién viaja', exact: true }) });
        await quien.getByLabel('Nombre y apellido').fill('Teresa Tercera');
        await quien.getByLabel('Teléfono').fill('+56900009010');
        await pagina.getByRole('button', { name: 'Agregar un pasajero' }).click();
        const acompanante = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Acompañante 1' }) });
        await acompanante.getByLabel('Nombre y apellido').fill('Ana Acompañante');
        await pagina.getByRole('checkbox', { name: /Declaro que informé/ }).check();
      },
    },
    {
      nombre: 'pedir-separados',
      ruta: '/pedir/en-la-ciudad',
      sesion: 'pasajero',
      accion: async (pagina) => {
        await viajeEnLaCiudad(pagina);
        await pagina.getByRole('button', { name: 'Agregar un pasajero' }).click();
        await pagina.getByRole('radio', { name: 'Vehículos separados' }).click();
        const acompanante = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Acompañante 1' }) });
        await acompanante.getByLabel('Nombre y apellido').fill('Ana Acompañante');
        await acompanante.getByLabel('Teléfono').fill('+56900009021');
        await pagina.getByRole('checkbox', { name: /Declaro que informé/ }).check();
      },
    },
    {
      nombre: 'revisa-tu-pedido-quien-viaja',
      ruta: '/pedir/en-la-ciudad',
      sesion: 'pasajero',
      accion: async (pagina) => {
        await viajeEnLaCiudad(pagina);
        await pagina.getByRole('radio', { name: 'Para otra persona' }).click();
        const quien = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Quién viaja', exact: true }) });
        await quien.getByLabel('Nombre y apellido').fill('Teresa Tercera');
        await quien.getByLabel('Teléfono').fill('+56900009010');
        await pagina.getByRole('button', { name: 'Agregar un pasajero' }).click();
        const acompanante = pagina.locator('section', { has: pagina.getByRole('heading', { name: 'Acompañante 1' }) });
        await acompanante.getByLabel('Nombre y apellido').fill('Ana Acompañante');
        await pagina.getByRole('checkbox', { name: /Declaro que informé/ }).check();
        await pagina.getByRole('button', { name: 'Pedir mi traslado' }).click();
        await pagina.getByRole('heading', { name: 'Revisa tu pedido' }).waitFor();
      },
    },
  ],
  'HU-45': [
    { nombre: 'mi-perfil', ruta: '/mi-perfil', sesion: 'pasajero' },
    {
      nombre: 'eliminar-cuenta',
      ruta: '/mi-perfil',
      sesion: 'pasajero',
      accion: async (pagina) => {
        await pagina.getByRole('button', { name: /Eliminar mi cuenta/ }).click();
        await pagina.getByRole('dialog', { name: '¿Eliminar tu cuenta?' }).waitFor();
      },
    },
  ],
};

// HU-69: cuatro viajes de aeropuerto de hoy (sintéticos): uno a tiempo, uno demorado 40 min (con propuesta y
// asignado a conductor1 para la app), uno cancelado por la aerolínea y una salida internacional. Usa simular_vuelo.
const VUELOS_HU69 = [
  'import json',
  'from datetime import timedelta',
  'from django.core.management import call_command',
  'from django.utils import timezone',
  'from apps.cuentas.models import Empresa',
  'from apps.flota.models import Conductor, ConductorVehiculo',
  'from apps.reservas import servicios',
  'from apps.reservas.models import Actor, EstadoViaje, Sentido, Viaje',
  `e = Empresa.objects.get(slug="${EMPRESA}")`,
  `despacho = e.usuarios.get(email="despacho@${EMPRESA}.example")`,
  'ahora = timezone.now().replace(second=0, microsecond=0)',
  'AEROPUERTO = "Aeropuerto Arturo Merino Benítez, Pudahuel"',
  'def viaje(tel, nombre, sentido, en_min, numero=None, tipo=None):',
  '    previo = Viaje.objects.filter(empresa=e, pasajero__telefono=tel, creado_en__date=timezone.localdate()).first()',
  '    if previo: return previo',
  '    hora = ahora + timedelta(minutes=en_min)',
  '    llegada = sentido == Sentido.DESDE_AEROPUERTO',
  '    datos = {"pasajero": {"nombre": nombre, "telefono": tel}, "sentido": sentido,',
  '             "origen_dir": AEROPUERTO if llegada else "Av. Apoquindo 3000, Las Condes",',
  '             "destino_dir": "Av. Apoquindo 3000, Las Condes" if llegada else AEROPUERTO,',
  '             "recogida_en": hora + timedelta(minutes=20) if llegada else hora - timedelta(hours=4),',
  '             "vuelo": {"numero": numero, "hora_programada": hora} if llegada else None,',
  '             "vuelo_salida": None if llegada else {"hora": hora, "tipo": tipo}}',
  '    return servicios.crear_viaje(empresa=e, datos=datos, canal="TELEFONO", estado_inicial=EstadoViaje.SOLICITADO,',
  '                                 actor=Actor.DESPACHADOR, usuario=despacho, validar_futuro=False)',
  'a_tiempo = viaje("+56900069001", "Valentina Sintética", Sentido.DESDE_AEROPUERTO, 70, "LA841")',
  'demorado = viaje("+56900069002", "Tomás Sintético", Sentido.DESDE_AEROPUERTO, 50, "H2290")',
  'cancelado = viaje("+56900069003", "Josefa Sintética", Sentido.DESDE_AEROPUERTO, 110, "JA131")',
  'salida = viaje("+56900069004", "Matías Sintético", Sentido.HACIA_AEROPUERTO, 300, tipo="INTERNACIONAL")',
  'call_command("simular_vuelo", a_tiempo.pk, "--eta-min", "0", "--estado", "PROGRAMADO", "--origen", "SCFA", stdout=open("/dev/null", "w"))',
  // La misma ETA no vuelve a proponer: se puede repetir (y así trae la ciudad de origen del simulador).
  'call_command("simular_vuelo", demorado.pk, "--eta-min", "40", "--estado", "DEMORADO", "--origen", "SAEZ", stdout=open("/dev/null", "w"))',
  'call_command("simular_vuelo", cancelado.pk, "--eta-min", "0", "--estado", "CANCELADO", "--origen", "SPJC", stdout=open("/dev/null", "w"))',
  'Viaje.objects.filter(pk=salida.pk).update(vuelo_salida_numero="LA 601")  # HU-69: número de salida opcional',
  `c = Conductor.objects.get(usuario__email="conductor1@${EMPRESA}.example")`,
  'veh = ConductorVehiculo.objects.filter(conductor=c).first().vehiculo',
  'Viaje.objects.filter(pk=demorado.pk).update(conductor=c, vehiculo=veh, estado=EstadoViaje.ACEPTADO)',
  'print(json.dumps({"a_tiempo": a_tiempo.pk, "demorado": demorado.pk, "cancelado": cancelado.pk, "salida": salida.pk}))',
].join('\n');
let vuelosDeHoy = null;

/** HU-69: crea (si faltan) los viajes de aeropuerto sintéticos de hoy y devuelve sus ids. */
function vuelosHU69() {
  vuelosDeHoy ??= JSON.parse(
    execFileSync('docker', ['compose', '-f', '../infra/docker-compose.dev.yml', 'exec', '-T', 'backend', 'python', 'manage.py', 'shell', '-c', VUELOS_HU69], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .at(-1),
  );
  return vuelosDeHoy;
}

// HU-64: una cuenta pendiente y otra para activar (sintéticas, con la clave de los usuarios demo del contenedor).
const CUENTAS_HU64 = [
  'import os',
  'from apps.cuentas.models import Empresa',
  'from apps.reservas import cuentas_pasajero as c',
  'from apps.reservas.models import CuentaPasajero',
  `e = Empresa.objects.get(slug="${EMPRESA}")`,
  'def asegurar(email, tel):',
  '    cuenta = CuentaPasajero.objects.filter(usuario__email=email).first()',
  '    datos = {"nombre": "Paula Sintética", "telefono": tel, "email": email, "password": os.environ["DATOS_DEMO_PASSWORD"]}',
  '    return cuenta or c.registrar(e, datos)',
  'asegurar("pendiente-hu64@correo.example", "+56900006401")',
  'print(c.token_activacion(asegurar("activa-hu64@correo.example", "+56900006402")))',
].join('\n');
let tokenActivacion = null;

/** HU-64: crea (si faltan) las cuentas sintéticas y devuelve el token de activación de la segunda. */
function tokenHU64() {
  tokenActivacion ??= execFileSync('docker', ['compose', '-f', '../infra/docker-compose.dev.yml', 'exec', '-T', 'backend', 'python', 'manage.py', 'shell', '-c', CUENTAS_HU64], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .at(-1);
  return tokenActivacion;
}

// HU-65: un viaje pedido por la cuenta activa de HU-64 (con la API, como lo haría el portal).
const VIAJE_HU65 = [
  'from datetime import timedelta',
  'from django.utils import timezone',
  'from rest_framework.test import APIClient',
  'from apps.reservas.models import CuentaPasajero',
  'from apps.reservas.cuentas_pasajero import reservas_de',
  'cuenta = CuentaPasajero.objects.get(usuario__email="activa-hu64@correo.example")',
  'viaje = reservas_de(cuenta).filter(estado="SOLICITADO").first()',
  'if viaje is None:',
  '    c = APIClient(HTTP_HOST="localhost")',
  '    c.force_authenticate(cuenta.usuario)',
  '    datos = {"origen_dir": "Av. Providencia 1234, Providencia", "destino_dir": "Plaza de Armas, Santiago",',
  '             "recogida_en": (timezone.now() + timedelta(hours=3)).isoformat(), "acepta_privacidad": True}',
  '    viaje_id = c.post("/api/mi-cuenta/solicitudes/", datos, format="json").data["id"]',
  'else:',
  '    viaje_id = viaje.pk',
  'print(viaje_id)',
].join('\n');
let viajeActivo = null;

function viajeHU65() {
  tokenHU64();
  viajeActivo ??= execFileSync('docker', ['compose', '-f', '../infra/docker-compose.dev.yml', 'exec', '-T', 'backend', 'python', 'manage.py', 'shell', '-c', VIAJE_HU65], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .at(-1);
  return viajeActivo;
}

// HU-66: el viaje de la cuenta de HU-64 pasa a ACEPTADO con conductor4, con mensajes sintéticos en su chat y soporte.
const PREPARAR_HU66 = [
  'from apps.chat import servicios as s',
  'from apps.flota.models import Conductor',
  'from apps.reservas.cuentas_pasajero import reservas_de',
  'from apps.reservas.models import CuentaPasajero, Viaje',
  'cuenta = CuentaPasajero.objects.get(usuario__email="activa-hu64@correo.example")',
  'v = reservas_de(cuenta).order_by("-pk").first()',
  `c = Conductor.objects.get(usuario__email="conductor4@${EMPRESA}.example")`,
  'from apps.flota.models import ConductorVehiculo',
  'veh = ConductorVehiculo.objects.filter(conductor=c).first().vehiculo',
  'Viaje.objects.filter(pk=v.pk).update(conductor=c, vehiculo=veh, estado="ACEPTADO")',
  'v.refresh_from_db()',
  'chat = s.conversacion_de_viaje(v)',
  'if not chat.mensajes.exists():',
  '    s.publicar(c.usuario, chat, "Hola, voy en camino. Llego en 10 minutos.")',
  '    s.publicar(cuenta.usuario, chat, "Perfecto, te espero en la entrada principal.")',
  'soporte = s.soporte_de(cuenta.usuario)',
  'if not soporte.mensajes.exists():',
  '    s.publicar(cuenta.usuario, soporte, f"[Viaje N.º {v.pk}] ¿Puedo llevar una bicicleta plegable?")',
  'print(v.pk)',
].join('\n');
let viajeConChat = null;

function viajeHU66() {
  viajeHU65();
  viajeConChat ??= execFileSync('docker', ['compose', '-f', '../infra/docker-compose.dev.yml', 'exec', '-T', 'backend', 'python', 'manage.py', 'shell', '-c', PREPARAR_HU66], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .at(-1);
  return viajeConChat;
}

/** HU-59: ingreso a la app del conductor con conductor1 (clave de los usuarios demo). */
async function ingresarApp(pagina) {
  // Las pantallas sin sesión comparten el contexto del ancho: si la app ya quedó con la sesión, no hay login.
  if (!(await pagina.getByLabel('Correo').isVisible({ timeout: 3000 }).catch(() => false))) return;
  await pagina.getByLabel('Correo').fill('conductor1@transportes-andes.example');
  await pagina.getByLabel('Contraseña', { exact: true }).fill(process.env.DATOS_DEMO_PASSWORD ?? '');
  await pagina.getByRole('button', { name: 'Ingresar' }).click();
}

/** Correo y clave de cada sesión: los usuarios demo comparten DATOS_DEMO_PASSWORD; el pasajero tiene la suya. */
function credenciales(alias) {
  if (alias === 'pasajero') {
    const email = process.env.CAPTURAS_PASAJERO_EMAIL;
    const clave = process.env.CAPTURAS_PASAJERO_PASSWORD;
    if (!email || !clave) throw new Error('Faltan CAPTURAS_PASAJERO_EMAIL y CAPTURAS_PASAJERO_PASSWORD.');
    return { email, clave };
  }
  const clave = process.env.DATOS_DEMO_PASSWORD;
  if (!clave) throw new Error('Falta DATOS_DEMO_PASSWORD para las pantallas con sesión.');
  // Un alias con @ es el correo completo (por ejemplo, un usuario de la empresa sin el módulo de cuentas).
  return { email: alias.includes('@') ? alias : `${alias}@${EMPRESA}.example`, clave };
}

async function iniciarSesion(pagina, alias) {
  const { email, clave } = credenciales(alias);
  await pagina.goto(`${URL_BASE}/login`);
  await pagina.getByLabel('Correo').fill(email);
  await pagina.getByLabel('Contraseña', { exact: true }).fill(clave);
  await pagina.getByRole('button', { name: 'Ingresar' }).click();
  try {
    await pagina.waitForURL((url) => url.pathname !== '/login', { timeout: 15000 });
  } catch {
    const aviso = (await pagina.getByRole('alert').first().textContent().catch(() => '')) || 'sin aviso';
    throw new Error(`No se pudo iniciar sesión como ${email}: ${aviso.trim()}`);
  }
  if (new URL(pagina.url()).pathname === '/primer-ingreso') {
    throw new Error(`${email} pide primer ingreso: corre datos_demo de nuevo.`);
  }
}

function llegoA(pagina, pantalla) {
  const ruta = new URL(pagina.url()).pathname;
  return pantalla.destino ? pantalla.destino.test(ruta) : ruta === pantalla.rutaFinal;
}

async function main() {
  const pedidas = process.argv.slice(2);
  const hus = pedidas.length ? pedidas : Object.keys(PANTALLAS);
  const desconocidas = hus.filter((hu) => !PANTALLAS[hu]);
  if (desconocidas.length) throw new Error(`Sin pantallas definidas: ${desconocidas.join(', ')}`);

  // CAPTURAS_EJECUTABLE: ruta a un Chromium ya instalado (por ejemplo en CI o un contenedor), en vez del canal.
  const ejecutable = process.env.CAPTURAS_EJECUTABLE;
  const navegador = await chromium.launch(
    ejecutable ? { executablePath: ejecutable, headless: true } : { channel: process.env.CAPTURAS_CANAL ?? 'msedge', headless: true },
  );
  let fallas = 0;
  try {
    for (const { sufijo, opciones } of ANCHOS) {
      // Un contexto por usuario y ancho: la sesión se reutiliza entre pantallas.
      const contextos = new Map();
      const contextoDe = async (alias) => {
        const clave = alias ?? '(sin sesión)';
        if (!contextos.has(clave)) {
          const ctx = await navegador.newContext({ locale: 'es-CL', timezoneId: 'America/Santiago', ...opciones });
          if (alias) await iniciarSesion(await ctx.newPage(), alias);
          contextos.set(clave, ctx);
        }
        return contextos.get(clave);
      };
      for (const hu of hus) {
        mkdirSync(join(EVIDENCIAS, hu), { recursive: true });
        // CAPTURAS_SOLO=nombre1,nombre2 toma solo esas pantallas (cuando cada una necesita datos distintos).
        const solo = process.env.CAPTURAS_SOLO?.split(',');
        for (const pantalla of PANTALLAS[hu].filter((p) => !solo || solo.includes(p.nombre))) {
          const ctx = await contextoDe(pantalla.sesion);
          const pagina = await ctx.newPage();
          // La ruta puede depender del ancho (p. ej. un enlace de un solo uso por captura).
          pantalla.rutaFinal = typeof pantalla.ruta === 'function' ? pantalla.ruta(sufijo) : pantalla.ruta;
          await pagina.goto(`${URL_BASE}${pantalla.rutaFinal}`);
          await pagina.waitForLoadState('networkidle');
          if (pantalla.accion) await pantalla.accion(pagina);
          const titulo = (await pagina.locator('h1').first().textContent({ timeout: 10000 }).catch(() => '')) ?? '';
          // CAPTURAS_PREFIJO (p. ej. «antes-») separa las capturas del antes y el después (CC-20).
          const archivo = join(EVIDENCIAS, hu, `${process.env.CAPTURAS_PREFIJO ?? ''}${pantalla.nombre}-${sufijo}.png`);
          if (llegoA(pagina, pantalla)) {
            await pagina.screenshot({ path: archivo, fullPage: true });
            console.log(`ok   ${hu} ${pantalla.nombre}-${sufijo} · ${new URL(pagina.url()).pathname} · «${titulo.trim()}»`);
          } else {
            fallas += 1;
            console.log(`FALLA ${hu} ${pantalla.nombre}-${sufijo}: terminó en ${new URL(pagina.url()).pathname}`);
          }
          await pagina.close();
        }
      }
      for (const ctx of contextos.values()) await ctx.close();
    }
  } finally {
    await navegador.close();
  }
  if (fallas) {
    console.error(`${fallas} captura(s) no llegaron a su pantalla.`);
    process.exit(1);
  }
}

await main();
