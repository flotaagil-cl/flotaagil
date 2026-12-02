// CC-28: recorrido completo de punta a punta, en local (no corre en el CI).
//
// Uso:  npm run recorrido:tarifas
//
// 1. El administrador configura la regla general y publica la tarifa desde el panel.
// 2. Se crea una reserva y su precio queda fijo.
// 3. El conductor la recorre con la API de la app y finaliza cobrando de más, con motivo (ajuste).
// 4. Se cierra la caja de su turno desde el panel, con una diferencia.
// 5. Se exporta el Excel desde Reportes y se revisa su contenido.
//
// Necesita el web en CAPTURAS_URL (por defecto http://localhost:5173), el backend con `datos_demo` y la
// clave de los usuarios demo en DATOS_DEMO_PASSWORD (no se imprime). Usa la empresa demo «taxi-pacifico»
// (sin tarifa en los datos demo) para no cambiar lo que muestran las capturas de Transportes Andes: cada
// corrida publica una versión nueva de su tarifa y deja un viaje y un cierre de caja sintéticos.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { chromium, request } from 'playwright-core';

const URL_BASE = process.env.CAPTURAS_URL ?? 'http://localhost:5173';
const EMPRESA = 'taxi-pacifico';
const CLAVE = process.env.DATOS_DEMO_PASSWORD ?? '';
const ADMIN = `admin@${EMPRESA}.example`;
// Coordenadas sintéticas (Providencia → Santiago centro).
const ORIGEN = { lat: -33.4263, lon: -70.6176 };
const DESTINO = { lat: -33.4378, lon: -70.6504 };
const PRECIO = 12000 + (Date.now() % 40) * 100; // cambia en cada corrida: siempre hay algo que publicar
const AJUSTE = 1000;
const FALTANTE = 500;

const pesos = (monto) => `$${new Intl.NumberFormat('es-CL').format(monto)}`;
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });

function paso(texto) {
  console.log(`\n▶ ${texto}`);
}

function comprobar(condicion, mensaje) {
  if (!condicion) throw new Error(`Falla: ${mensaje}`);
  console.log(`  ✓ ${mensaje}`);
}

/** Cliente de la API con el access de una sesión (del panel o de la app). */
async function clienteApi(ruta, email) {
  // Como el navegador: el backend rechaza el login sin un origen permitido.
  const ctx = await request.newContext({ baseURL: URL_BASE, extraHTTPHeaders: { Origin: new URL(URL_BASE).origin } });
  const login = await ctx.post(ruta, { data: { email, password: CLAVE } });
  if (!login.ok()) throw new Error(`No se pudo iniciar sesión como ${email} (${login.status()}).`);
  const { access } = await login.json();
  const llamar = async (metodo, url, data) => {
    const respuesta = await ctx.fetch(url, { method: metodo, data, headers: { Authorization: `Bearer ${access}` } });
    const cuerpo = await respuesta.text();
    if (!respuesta.ok()) throw new Error(`${metodo} ${url} → ${respuesta.status()}: ${cuerpo.slice(0, 300)}`);
    return cuerpo ? JSON.parse(cuerpo) : null;
  };
  return { ctx, get: (u) => llamar('GET', u), post: (u, d) => llamar('POST', u, d ?? {}), patch: (u, d) => llamar('PATCH', u, d) };
}

/** Lee los archivos de un .xlsx (zip) sin dependencias: directorio central + inflate. */
function leerXlsx(ruta) {
  const zip = readFileSync(ruta);
  const fin = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let pos = zip.readUInt32LE(fin + 16);
  const archivos = {};
  for (let i = 0; i < zip.readUInt16LE(fin + 10); i += 1) {
    const metodo = zip.readUInt16LE(pos + 10);
    const tamano = zip.readUInt32LE(pos + 20);
    const largoNombre = zip.readUInt16LE(pos + 28);
    const extra = zip.readUInt16LE(pos + 30);
    const comentario = zip.readUInt16LE(pos + 32);
    const local = zip.readUInt32LE(pos + 42);
    const nombre = zip.toString('utf8', pos + 46, pos + 46 + largoNombre);
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const datos = zip.subarray(inicio, inicio + tamano);
    archivos[nombre] = (metodo === 8 ? inflateRawSync(datos) : datos).toString('utf8');
    pos += 46 + largoNombre + extra + comentario;
  }
  return archivos;
}

async function iniciarSesionPanel(pagina) {
  await pagina.goto(`${URL_BASE}/login`);
  await pagina.getByLabel('Correo').fill(ADMIN);
  await pagina.getByLabel('Contraseña', { exact: true }).fill(CLAVE);
  await pagina.getByRole('button', { name: 'Ingresar' }).click();
  await pagina.waitForURL((url) => url.pathname !== '/login', { timeout: 15000 });
}

const EN_EJECUCION = ['ASIGNADO', 'ACEPTADO', 'EN_CAMINO', 'EN_ZONA', 'PASAJERO_A_BORDO'];

/** Un conductor demo sin viaje en ejecución (RN-03), elegido desde el panel: un solo login en la app. */
async function asignarAUnConductorLibre(panel, viajeId) {
  const filtro = EN_EJECUCION.map((estado) => `estado=${estado}`).join('&');
  const ocupados = await panel.get(`/api/viajes/?${filtro}&page_size=200`);
  const idsOcupados = new Set(
    (ocupados.results ?? ocupados).map((v) => (typeof v.conductor === 'object' ? v.conductor?.id : v.conductor)),
  );
  const conductores = await panel.get('/api/conductores/?page_size=100');
  const libre = (conductores.results ?? conductores).find(
    (c) => !idsOcupados.has(c.id) && /^conductor\d@/.test(c.email ?? ''),
  );
  if (!libre) throw new Error('Ningún conductor demo está libre: corre datos_demo de nuevo.');
  const app = await clienteApi('/api/auth/app/token/', libre.email);
  const perfil = await app.get('/api/app/perfil/');
  if (!perfil.consentimiento_gps_en) await app.post('/api/app/consentimiento/');
  if (perfil.estado !== 'DISPONIBLE') {
    const vehiculo = perfil.vehiculos?.[0]?.id;
    await app.post('/api/app/turno/', { estado: 'DISPONIBLE', ...(vehiculo && { vehiculo }) });
  }
  await panel.post(`/api/viajes/${viajeId}/asignar/`, { conductor: perfil.id });
  return { app, perfil };
}

async function main() {
  if (!CLAVE) throw new Error('Falta DATOS_DEMO_PASSWORD.');
  const panel = await clienteApi('/api/auth/token/', ADMIN);
  const navegador = await chromium.launch({ channel: process.env.CAPTURAS_CANAL ?? 'msedge', headless: true });
  const contexto = await navegador.newContext({
    locale: 'es-CL',
    timezoneId: 'America/Santiago',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  const pagina = await contexto.newPage();
  try {
    paso('1. El administrador configura y publica la tarifa');
    await panel.post('/api/tarifas/borrador/');
    const reglas = await panel.get('/api/tarifas/reglas/');
    const general = (reglas.results ?? reglas).find((r) => r.es_general);
    await panel.patch(`/api/tarifas/reglas/${general.id}/`, { formula: 'FIJO', parametros: { precio: PRECIO } });
    await panel.patch('/api/tarifas/politica-cobro/', { ajuste_conductor: 'CON_MOTIVO', tope_ajuste: 5000 });
    await iniciarSesionPanel(pagina);
    await pagina.goto(`${URL_BASE}/tarifas`);
    await pagina.getByRole('button', { name: 'Revisar y publicar' }).click();
    const dialogo = pagina.getByRole('dialog', { name: 'Revisar y publicar' });
    await dialogo.getByRole('button', { name: 'Publicar ahora' }).click();
    await dialogo.getByText(/ya está vigente/).waitFor({ timeout: 15000 });
    const resumen = await panel.get('/api/tarifas/');
    comprobar(resumen.vigente?.numero >= 1, `versión ${resumen.vigente?.numero} vigente con la regla general a ${pesos(PRECIO)}`);

    paso('2. Se crea una reserva y su precio queda fijo');
    const viaje = await panel.post('/api/viajes/', {
      pasajero: { nombre: 'Pasajero Recorrido Sintético', telefono: '+56 9 0000 9101' },
      origen_dir: 'Av. Providencia 1234, Providencia',
      origen_coordenadas: ORIGEN,
      destino_dir: 'Plaza de Armas, Santiago',
      destino_coordenadas: DESTINO,
      recogida_en: new Date(Date.now() + 20 * 60_000).toISOString(),
    });
    const { cotizacion } = await panel.get(`/api/viajes/${viaje.id}/cotizacion/`);
    comprobar(cotizacion.estado === 'FIJA', `reserva #${viaje.id} con precio fijo (${cotizacion.estado})`);
    const total = cotizacion.total_calculado;
    comprobar(total >= PRECIO, `debe cobrarse ${pesos(total)}`);

    paso('3. El conductor finaliza con un ajuste');
    const { app, perfil } = await asignarAUnConductorLibre(panel, viaje.id);
    const pendiente = (await app.get('/api/app/perfil/')).asignacion_pendiente;
    comprobar(pendiente?.viaje === viaje.id, `asignado a ${perfil.nombre}, ve ${pesos(pendiente?.cobro?.total ?? total)} al recibirlo`);
    await app.post(`/api/app/asignaciones/${pendiente.asignacion}/aceptar/`);
    await app.post(`/api/app/viajes/${viaje.id}/en-camino/`);
    await app.post('/api/app/posiciones/', {
      posiciones: [{ ...ORIGEN, precision_m: 8, registrada_en: new Date().toISOString() }],
    });
    const enZona = await app.get('/api/app/viaje-activo/');
    comprobar(enZona.viaje?.estado === 'EN_ZONA', 'llega a la geocerca de recogida (EN_ZONA)');
    await app.post(`/api/app/viajes/${viaje.id}/a-bordo/`);
    const cobrado = total + AJUSTE;
    await app.post(`/api/app/viajes/${viaje.id}/finalizar/`, { metodo: 'EFECTIVO', monto: cobrado, motivo: 'Tiempo de espera' });
    const { lineas } = (await panel.get(`/api/viajes/${viaje.id}/cotizacion/`)).cotizacion;
    const ajuste = lineas.find((l) => l.tipo === 'AJUSTE');
    comprobar(ajuste?.monto === AJUSTE && ajuste.estado === 'APLICADO', `finalizado cobrando ${pesos(cobrado)}, ajuste de ${pesos(AJUSTE)} aplicado`);
    await app.post('/api/app/turno/', { estado: 'NO_DISPONIBLE' });

    paso('4. Se cierra la caja con diferencia');
    await pagina.goto(`${URL_BASE}/caja`);
    const fila = pagina.getByRole('row').filter({ hasText: perfil.nombre }).filter({ hasText: pesos(total) });
    await fila.first().getByRole('button', { name: 'Cerrar caja…' }).click();
    const rendido = cobrado - FALTANTE;
    await pagina.getByLabel('Efectivo rendido (CLP)').fill(String(rendido));
    await pagina.getByLabel('Observación').fill('Faltaron $500 (recorrido sintético).');
    await pagina.getByRole('button', { name: 'Cerrar caja', exact: true }).click();
    await fila.first().waitFor({ state: 'detached', timeout: 15000 });
    comprobar(true, `caja cerrada: rindió ${pesos(rendido)} de ${pesos(cobrado)} (falta ${pesos(FALTANTE)})`);

    paso('5. Se exporta el Excel y se revisa');
    await pagina.goto(`${URL_BASE}/reportes?tipo=traslados&desde=${hoy()}&hasta=${hoy()}`);
    await pagina.getByRole('table', { name: 'Traslados con detalle de cobro' }).waitFor();
    await pagina.getByRole('button', { name: 'Exportar Excel' }).click();
    const excel = pagina.getByRole('dialog', { name: 'Exportar Excel' });
    await excel.getByRole('checkbox', { name: /Tarifas usadas/ }).check();
    const [descarga] = await Promise.all([
      pagina.waitForEvent('download'),
      excel.getByRole('button', { name: 'Descargar .xlsx' }).click(),
    ]);
    const archivo = join(mkdtempSync(join(tmpdir(), 'recorrido-')), descarga.suggestedFilename());
    await descarga.saveAs(archivo);
    comprobar(descarga.suggestedFilename() === `flotaagil-traslados-${hoy()}_${hoy()}.xlsx`, `descargado ${descarga.suggestedFilename()}`);
    const partes = leerXlsx(archivo);
    const libro = partes['xl/workbook.xml'];
    for (const hoja of ['Traslados', 'Detalle de cobro', 'Cierres de caja', 'Resumen', 'Tarifas usadas']) {
      comprobar(libro.includes(`name="${hoja}"`), `hoja «${hoja}»`);
    }
    const hojas = Object.entries(partes).filter(([n]) => n.startsWith('xl/worksheets/')).map(([, x]) => x);
    const textos = hojas.join('') + (partes['xl/sharedStrings.xml'] ?? '');
    comprobar(textos.includes(`<v>${viaje.id}</v>`), `la reserva #${viaje.id} está en Traslados`);
    comprobar(textos.includes('Tiempo de espera'), 'el ajuste está en el Detalle de cobro');
    comprobar(textos.includes(`<v>-${FALTANTE}</v>`), `el cierre con −${pesos(FALTANTE)} está en Cierres de caja`);
    comprobar(!textos.includes('0000 9101') && !textos.includes('+5690000'), 'sin el teléfono del pasajero');
    await app.ctx.dispose();
    console.log('\nRecorrido completo en verde.');
  } finally {
    await panel.ctx.dispose();
    await navegador.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
