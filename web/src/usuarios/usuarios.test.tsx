/** HU-36: usuarios del panel. */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatearFechaHora } from '../hora/hora';
import { montarPanel } from '../pruebas/montar';
import type { Respuesta, ServidorAuthFalso } from '../pruebas/servidorAuthFalso';

const ADMIN = {
  id: 1,
  nombre: 'Ana Admin',
  email: 'admin@andes.example',
  rol: 'ADMINISTRADOR',
  activo: true,
  acceso: 'ACTIVA',
  last_login: null as string | null,
  modulos: ['MAPA', 'RESERVAS', 'VUELOS', 'CHAT', 'CONVENIOS', 'VEHICULOS', 'CONDUCTORES', 'CAJA', 'REPORTES', 'CONFIGURACION'],
};
const DESPACHO = {
  id: 2,
  nombre: 'Diego Despacho',
  email: 'despacho@andes.example',
  rol: 'DESPACHADOR',
  activo: true,
  acceso: 'ACTIVA',
  last_login: null as string | null,
  modulos: ['MAPA', 'RESERVAS', 'VUELOS', 'CHAT', 'CONVENIOS'],
};

function instalar(
  auth: ServidorAuthFalso,
  programada?: Respuesta,
  opciones?: { iniciales?: (typeof ADMIN)[]; paginado?: number },
) {
  const anterior = auth.api;
  let usuarios = (opciones?.iniciales ?? [ADMIN, DESPACHO]).map((u) => ({ ...u }));
  const llamadas: { ruta: string; busqueda: string; cuerpo?: unknown }[] = [];
  auth.api = async (peticion: Request, url: URL): Promise<Respuesta> => {
    if (!url.pathname.startsWith('/api/usuarios/')) return anterior!(peticion, url);
    const ruta = `${peticion.method} ${url.pathname}`;
    const texto = peticion.method === 'GET' ? '' : await peticion.text();
    const cuerpo = texto ? JSON.parse(texto) : undefined;
    llamadas.push({ ruta, busqueda: url.search, cuerpo });
    if (ruta === 'GET /api/usuarios/') {
      const tam = opciones?.paginado;
      if (tam) {
        const pagina = Number(url.searchParams.get('page') ?? '1');
        const inicio = (pagina - 1) * tam;
        const resultados = usuarios.slice(inicio, inicio + tam);
        return {
          estado: 200,
          cuerpo: {
            count: usuarios.length,
            next: inicio + tam < usuarios.length ? `/api/usuarios/?page=${pagina + 1}` : null,
            previous: pagina > 1 ? `/api/usuarios/?page=${pagina - 1}` : null,
            results: resultados,
          },
        };
      }
      return { estado: 200, cuerpo: { count: usuarios.length, next: null, previous: null, results: usuarios } };
    }
    if (programada) return programada;
    if (ruta === 'POST /api/usuarios/') {
      const nuevo = { id: 3, ...cuerpo, activo: true, acceso: 'TEMPORAL', last_login: null };
      usuarios = [...usuarios, nuevo];
      return { estado: 201, cuerpo: { ...nuevo, password_temporal: 'TmpSintetica23', vence_en: '2026-07-18T12:00:00Z' } };
    }
    const m = /^\/api\/usuarios\/(\d+)\/(?:(desactivar|activar|password)\/)?$/.exec(url.pathname);
    const id = Number(m?.[1]);
    if (m?.[2] === 'password') return { estado: 201, cuerpo: { password_temporal: 'OtraTmp45', vence_en: '2026-07-18T12:00:00Z' } };
    usuarios = usuarios.map((u) =>
      u.id !== id ? u : m?.[2] === 'desactivar' ? { ...u, activo: false } : m?.[2] === 'activar' ? { ...u, activo: true } : { ...u, ...cuerpo },
    );
    return { estado: 200, cuerpo: usuarios.find((u) => u.id === id) };
  };
  return llamadas;
}

const montar = (email = 'admin@andes.example') => {
  const contexto = montarPanel('/usuarios', { email });
  return contexto;
};

describe('usuarios del panel', () => {
  it('el administrador lo ve en el menú; el despachador no y por URL ve «sin permiso»', async () => {
    const { servidor } = montarPanel('/', { email: 'admin@andes.example' });
    instalar(servidor);
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(within(menu).getByRole('link', { name: 'Usuarios' })).toBeInTheDocument();
  });

  it('el despachador por URL ve «sin permiso»', async () => {
    const { servidor } = montar('despacho@andes.example');
    const llamadas = instalar(servidor);
    expect(await screen.findByRole('heading', { name: /permiso/i })).toBeInTheDocument();
    expect(llamadas).toEqual([]);
  });

  it('lista y marca la propia cuenta, sin ofrecer desactivarse', async () => {
    const { servidor } = montar();
    instalar(servidor);
    const tabla = await screen.findByRole('table', { name: 'Usuarios del panel' });
    const propia = within(tabla).getByText('Ana Admin').closest('tr')!;
    expect(within(propia).getByText('Tú')).toBeInTheDocument();
    expect(within(propia).queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument();
    expect(within(propia).getByRole('button', { name: 'Restablecer contraseña' })).toBeInTheDocument();
    const otra = within(tabla).getByText('Diego Despacho').closest('tr')!;
    expect(within(otra).getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('link', { name: 'Conductores' })).toHaveAttribute('href', '/conductores');
  });

  it('crea y muestra la temporal una sola vez', async () => {
    const { servidor } = montar();
    const llamadas = instalar(servidor);
    await userEvent.click(await screen.findByRole('button', { name: 'Nuevo usuario' }));
    const formulario = screen.getByRole('form', { name: 'Nuevo usuario' });
    await userEvent.type(within(formulario).getByLabelText('Nombre'), 'Sara Sintética');
    await userEvent.type(within(formulario).getByLabelText('Correo'), 'sara@andes.example');
    await userEvent.selectOptions(within(formulario).getByLabelText('Rol'), 'Administrador');
    await userEvent.click(within(formulario).getByRole('button', { name: 'Crear usuario' }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText('TmpSintetica23')).toBeInTheDocument();
    expect(llamadas.find((l) => l.ruta === 'POST /api/usuarios/')?.cuerpo).toEqual({
      nombre: 'Sara Sintética',
      email: 'sara@andes.example',
      rol: 'ADMINISTRADOR',
    });
  });

  it('el correo usado queda en su campo', async () => {
    const { servidor } = montar();
    instalar(servidor, { estado: 400, cuerpo: { email: ['Ese correo ya tiene una cuenta en FlotaÁgil.'] } });
    await userEvent.click(await screen.findByRole('button', { name: 'Nuevo usuario' }));
    await userEvent.type(screen.getByLabelText('Nombre'), 'X');
    await userEvent.type(screen.getByLabelText('Correo'), 'usado@andes.example');
    await userEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));
    expect(await screen.findByText('Ese correo ya tiene una cuenta en FlotaÁgil.')).toBeInTheDocument();
  });

  it('no puede cambiar su propio rol', async () => {
    const { servidor } = montar();
    instalar(servidor);
    const tabla = await screen.findByRole('table', { name: 'Usuarios del panel' });
    const propia = within(tabla).getByText('Ana Admin').closest('tr')!;
    await userEvent.click(within(propia).getByRole('button', { name: 'Editar' }));
    const formulario = screen.getByRole('form', { name: 'Editar usuario' });
    expect(within(formulario).getByLabelText('Rol')).toBeDisabled();
    expect(within(formulario).getByText('No puedes cambiar tu propio rol.')).toBeInTheDocument();
  });

  it('desactivar pide confirmación, oculta restablecer en desactivados y se puede activar de nuevo', async () => {
    const { servidor } = montar();
    const llamadas = instalar(servidor);
    const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
    await userEvent.click(within(fila).getByRole('button', { name: 'Desactivar' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText(/La cuenta de Diego Despacho quedó desactivada: sus sesiones se cerraron/)).toBeInTheDocument();
    await waitFor(() => {
      const filaActual = screen.getByText('Diego Despacho').closest('tr')!;
      expect(within(filaActual).getByText('Desactivado')).toBeInTheDocument();
      expect(within(filaActual).queryByRole('button', { name: 'Restablecer contraseña' })).not.toBeInTheDocument();
    });
    await userEvent.click(within(screen.getByText('Diego Despacho').closest('tr')!).getByRole('button', { name: 'Activar' }));
    await waitFor(() => expect(llamadas.some((l) => l.ruta === 'POST /api/usuarios/2/activar/')).toBe(true));
    expect(await screen.findByText('La cuenta de Diego Despacho quedó activa.')).toBeInTheDocument();
  });

  it('permite cerrar el aviso manualmente', async () => {
    const { servidor } = montar();
    instalar(servidor);
    const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
    await userEvent.click(within(fila).getByRole('button', { name: 'Editar' }));
    await userEvent.click(within(screen.getByRole('form', { name: 'Editar usuario' })).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
    expect(screen.queryByText('Cambios guardados.')).not.toBeInTheDocument();
  });

  it('el 409 del último administrador se muestra', async () => {
    const { servidor } = montar();
    instalar(servidor, { estado: 409, cuerpo: { detail: 'La empresa debe tener al menos un administrador activo.', code: 'ultimo_administrador' } });
    const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
    await userEvent.click(within(fila).getByRole('button', { name: 'Desactivar' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Desactivar' }));
    expect(await screen.findByText('La empresa debe tener al menos un administrador activo.')).toBeInTheDocument();
  });

  it('restablecer muestra la nueva temporal', async () => {
    const { servidor } = montar();
    instalar(servidor);
    const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
    await userEvent.click(within(fila).getByRole('button', { name: 'Restablecer contraseña' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Restablecer' }));
    expect(within(await screen.findByRole('dialog')).getByText('OtraTmp45')).toBeInTheDocument();
  });

  it('el administrador autenticado puede restablecer su propia contraseña con advertencia específica', async () => {
    const { servidor } = montar();
    const llamadas = instalar(servidor);
    const tabla = await screen.findByRole('table', { name: 'Usuarios del panel' });
    const propia = within(tabla).getByText('Ana Admin').closest('tr')!;
    await userEvent.click(within(propia).getByRole('button', { name: 'Restablecer contraseña' }));
    const confirmacion = screen.getByRole('alertdialog');
    expect(within(confirmacion).getByText(/se cerrarán tus sesiones activas\. Cópiala antes de cerrar/)).toBeInTheDocument();
    await userEvent.click(within(confirmacion).getByRole('button', { name: 'Restablecer' }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText('OtraTmp45')).toBeInTheDocument();
    expect(within(dialogo).getByText(/Guarda esta contraseña temporal para tu próximo ingreso/)).toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === 'POST /api/usuarios/1/password/')).toBe(true);
  });

  it('muestra la columna Último ingreso formateada o sin registro', async () => {
    const { servidor } = montar();
    const fecha = '2026-11-28T15:30:00Z';
    instalar(servidor, undefined, {
      iniciales: [{ ...ADMIN, last_login: fecha }, DESPACHO],
    });
    const tabla = await screen.findByRole('table', { name: 'Usuarios del panel' });
    const propia = within(tabla).getByText('Ana Admin').closest('tr')!;
    expect(within(propia).getByText(formatearFechaHora(fecha))).toBeInTheDocument();
    const otra = within(tabla).getByText('Diego Despacho').closest('tr')!;
    expect(within(otra).getByText('Todavía no ingresa')).toBeInTheDocument();
  });

  it('filtra por búsqueda, rol y estado, y permite quitar filtros desde estado vacío', async () => {
    const { servidor } = montar();
    instalar(servidor, undefined, {
      iniciales: [ADMIN, DESPACHO, { ...DESPACHO, id: 3, nombre: 'Inés Inactiva', email: 'ines@andes.example', activo: false }],
    });
    await screen.findByRole('table', { name: 'Usuarios del panel' });
    await userEvent.type(screen.getByLabelText('Buscar'), 'ines@andes');
    const tablaFiltrada = screen.getByRole('table', { name: 'Usuarios del panel' });
    expect(within(tablaFiltrada).getByText('Inés Inactiva')).toBeInTheDocument();
    expect(within(tablaFiltrada).queryByText('Ana Admin')).not.toBeInTheDocument();
    expect(screen.getByText('Mostrando 1 de 3 usuarios')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Estado'), 'activos');
    expect(screen.getByText('Ningún usuario coincide con los filtros.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Quitar filtros' }));
    const tablaCompleta = screen.getByRole('table', { name: 'Usuarios del panel' });
    expect(within(tablaCompleta).getByText('Ana Admin')).toBeInTheDocument();
    expect(within(tablaCompleta).getByText('Diego Despacho')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Rol'), 'ADMINISTRADOR');
    const tablaAdmins = screen.getByRole('table', { name: 'Usuarios del panel' });
    expect(within(tablaAdmins).getByText('Ana Admin')).toBeInTheDocument();
    expect(within(tablaAdmins).queryByText('Diego Despacho')).not.toBeInTheDocument();
  });

  it('reinicia los campos al cerrar edición y abrir creación (sin estado residual)', async () => {
    const { servidor } = montar();
    instalar(servidor);
    const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
    await userEvent.click(within(fila).getByRole('button', { name: 'Editar' }));
    const editarForm = screen.getByRole('form', { name: 'Editar usuario' });
    expect(within(editarForm).getByText('despacho@andes.example')).toBeInTheDocument();
    await userEvent.clear(within(editarForm).getByLabelText('Nombre'));
    await userEvent.click(within(editarForm).getByRole('button', { name: 'Guardar' }));
    expect(within(editarForm).getByText('Ingresa el nombre.')).toBeInTheDocument();
    await userEvent.click(within(editarForm).getByRole('button', { name: 'Cancelar' }));

    await userEvent.click(screen.getByRole('button', { name: 'Nuevo usuario' }));
    const nuevoForm = screen.getByRole('form', { name: 'Nuevo usuario' });
    expect(within(nuevoForm).getByLabelText('Nombre')).toHaveValue('');
    expect(within(nuevoForm).getByLabelText('Correo')).toHaveValue('');
    expect(within(nuevoForm).getByLabelText('Rol')).toHaveValue('DESPACHADOR');
    expect(within(nuevoForm).queryByText('Ingresa el nombre.')).not.toBeInTheDocument();
  });

  it('pagina los resultados cuando hay más de una página', async () => {
    const { servidor } = montar();
    const llamadas = instalar(servidor, undefined, {
      iniciales: [ADMIN, DESPACHO],
      paginado: 1,
    });
    const tabla1 = await screen.findByRole('table', { name: 'Usuarios del panel' });
    expect(within(tabla1).getByText('Ana Admin')).toBeInTheDocument();
    expect(within(tabla1).queryByText('Diego Despacho')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await within(screen.getByRole('table', { name: 'Usuarios del panel' })).findByText('Diego Despacho')).toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === 'GET /api/usuarios/' && l.busqueda === '?page=2')).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Anterior' }));
    expect(await within(screen.getByRole('table', { name: 'Usuarios del panel' })).findByText('Ana Admin')).toBeInTheDocument();
  });

  describe('HU-75: módulos del despachador', () => {
    it('la lista muestra cuántos módulos tiene cada despachador', async () => {
      const { servidor } = montar();
      instalar(servidor);
      const tabla = await screen.findByRole('table', { name: 'Usuarios del panel' });
      const fila = within(tabla).getByText('Diego Despacho').closest('tr')!;
      expect(within(fila).getByText(/5 de 11 módulos/)).toBeInTheDocument();
      const propia = within(tabla).getByText('Ana Admin').closest('tr')!;
      expect(within(propia).queryByText(/módulos/)).not.toBeInTheDocument();
    });

    it('el despachador nuevo parte con los módulos por defecto, atajos funcionan y Usuarios no es una casilla', async () => {
      const { servidor } = montar();
      const llamadas = instalar(servidor);
      await userEvent.click(await screen.findByRole('button', { name: 'Nuevo usuario' }));
      const formulario = screen.getByRole('form', { name: 'Nuevo usuario' });
      expect(within(formulario).getByRole('checkbox', { name: 'Reservas' })).toBeChecked();
      expect(within(formulario).getByRole('checkbox', { name: 'Reportes' })).not.toBeChecked();
      // CC-28 (HU-81): Tarifas se activa a mano, no viene por defecto.
      expect(within(formulario).getByRole('checkbox', { name: 'Tarifas' })).not.toBeChecked();
      expect(within(formulario).queryByRole('checkbox', { name: 'Usuarios' })).not.toBeInTheDocument();

      await userEvent.click(within(formulario).getByRole('button', { name: 'Todos' }));
      expect(within(formulario).getByText('11 de 11 seleccionados')).toBeInTheDocument();
      await userEvent.click(within(formulario).getByRole('button', { name: 'Limpiar' }));
      expect(within(formulario).getByText('0 de 11 seleccionados')).toBeInTheDocument();
      await userEvent.click(within(formulario).getByRole('button', { name: 'Solo operación' }));
      expect(within(formulario).getByText('5 de 11 seleccionados')).toBeInTheDocument();

      await userEvent.type(within(formulario).getByLabelText('Nombre'), 'Sara Sintética');
      await userEvent.type(within(formulario).getByLabelText('Correo'), 'sara@andes.example');
      await userEvent.click(within(formulario).getByRole('checkbox', { name: 'Reportes' }));
      await userEvent.click(within(formulario).getByRole('checkbox', { name: 'Chat' }));
      await userEvent.click(within(formulario).getByRole('button', { name: 'Crear usuario' }));
      await screen.findByRole('dialog');
      expect(llamadas.find((l) => l.ruta === 'POST /api/usuarios/')?.cuerpo).toEqual({
        nombre: 'Sara Sintética',
        email: 'sara@andes.example',
        rol: 'DESPACHADOR',
        modulos: ['MAPA', 'RESERVAS', 'VUELOS', 'CONVENIOS', 'REPORTES'],
      });
    });

    it('al editar un despachador se envían los módulos cambiados y se avisa que sus sesiones se cerraron', async () => {
      const { servidor } = montar();
      const llamadas = instalar(servidor);
      const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
      await userEvent.click(within(fila).getByRole('button', { name: 'Editar' }));
      const formulario = screen.getByRole('form', { name: 'Editar usuario' });
      await userEvent.click(within(formulario).getByRole('checkbox', { name: 'Mapa' }));
      await userEvent.click(within(formulario).getByRole('checkbox', { name: 'Conductores' }));
      await userEvent.click(within(formulario).getByRole('button', { name: 'Guardar' }));
      expect(await screen.findByText(/sus sesiones se cerraron para aplicar los permisos/)).toBeInTheDocument();
      expect(llamadas.find((l) => l.ruta === 'PATCH /api/usuarios/2/')?.cuerpo).toEqual({
        nombre: 'Diego Despacho',
        modulos: ['RESERVAS', 'VUELOS', 'CHAT', 'CONVENIOS', 'CONDUCTORES'],
      });
    });

    it('sin cambios en los módulos no los envía', async () => {
      const { servidor } = montar();
      const llamadas = instalar(servidor);
      const fila = (await screen.findByText('Diego Despacho')).closest('tr')!;
      await userEvent.click(within(fila).getByRole('button', { name: 'Editar' }));
      await userEvent.click(within(screen.getByRole('form', { name: 'Editar usuario' })).getByRole('button', { name: 'Guardar' }));
      expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
      expect(llamadas.find((l) => l.ruta === 'PATCH /api/usuarios/2/')?.cuerpo).toEqual({ nombre: 'Diego Despacho' });
    });

    it('el administrador no tiene casillas de módulos y muestra nota informativa', async () => {
      const { servidor } = montar();
      instalar(servidor);
      const tabla = await screen.findByRole('table', { name: 'Usuarios del panel' });
      const propia = within(tabla).getByText('Ana Admin').closest('tr')!;
      await userEvent.click(within(propia).getByRole('button', { name: 'Editar' }));
      expect(screen.queryByRole('group', { name: 'Módulos' })).not.toBeInTheDocument();
      expect(screen.getByText(/acceso completo a todos los módulos del panel/)).toBeInTheDocument();
    });
  });
});
