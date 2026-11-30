/** DC-68 y CC-23/DC-75: configuración de la empresa en el panel, solo el administrador. */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { montarPanel } from '../pruebas/montar';
import { ServidorAuthFalso, type Respuesta } from '../pruebas/servidorAuthFalso';
import { validarTelefonoOpcional } from './parametros';

const RUTA = '/api/configuracion-empresa/';

class ServidorConfiguracionFalso {
  datos: Record<string, unknown> = {
    telefono_central: '',
    whatsapp_central: '+56999900000',
    confirmacion_antes_horas: 24,
    confirmacion_plazo_corto_min: 60,
    cierre_no_confirmada_horas: 2,
    reserva_publica_max_ip_hora: 20,
    reserva_publica_max_correo_hora: 5,
    reserva_publica_max_convenio_hora: 50,
    convenio_pase_max_fallos: 5,
    convenio_pase_bloqueo_min: 15,
    convenio_pase_vigencia_min: 120,
    convenio_max_personas: 10,
  };
  cuerpos: unknown[] = [];
  siguiente: Respuesta | null = null;
  private readonly anterior: ServidorAuthFalso['api'];

  constructor(auth: ServidorAuthFalso) {
    this.anterior = auth.api;
    auth.api = (peticion, url) => this.atender(peticion, url);
  }

  private async atender(peticion: Request, url: URL): Promise<Respuesta> {
    if (url.pathname !== RUTA) return this.anterior!(peticion, url);
    if (peticion.method === 'PATCH') {
      const cuerpo = JSON.parse(await peticion.text()) as Record<string, unknown>;
      this.cuerpos.push(cuerpo);
      if (this.siguiente) return this.siguiente;
      this.datos = {
        ...this.datos,
        ...cuerpo,
        telefono_central: String(cuerpo.telefono_central ?? '').replace(/\s/g, ''),
        whatsapp_central: String(cuerpo.whatsapp_central ?? '').replace(/\s/g, ''),
      };
    }
    return { estado: 200, cuerpo: this.datos };
  }
}

function montar(ruta = '/configuracion', email = 'admin@andes.example', { moduloCuentas = true } = {}) {
  const servidor = new ServidorAuthFalso();
  if (!moduloCuentas) {
    const fetchBase = servidor.fetch;
    servidor.fetch = async (entrada, init) => {
      const res = await fetchBase(entrada, init);
      const url = new URL(entrada instanceof Request ? entrada.url : entrada, 'http://localhost');
      if ((url.pathname === '/api/auth/refresh/' || url.pathname === '/api/auth/yo/') && res.ok) {
        const json = (await res.json()) as Record<string, unknown>;
        const ajuste = { modulo_cuentas: false, slug: 'taxi-pacifico', razon_social: 'Taxi Pacífico Ltda.' };
        if (json.usuario && typeof json.usuario === 'object') {
          const u = json.usuario as Record<string, unknown>;
          json.usuario = { ...u, empresa: { ...(u.empresa as Record<string, unknown>), ...ajuste } };
        } else if (json.empresa && typeof json.empresa === 'object') {
          json.empresa = { ...(json.empresa as Record<string, unknown>), ...ajuste };
        }
        return new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return res;
    };
  }
  const contexto = montarPanel(ruta, { email, servidor });
  return { ...contexto, config: new ServidorConfiguracionFalso(contexto.servidor) };
}

describe('permisos', () => {
  it('el administrador la ve en el menú', async () => {
    montar('/');
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(within(menu).getByRole('link', { name: 'Configuración' })).toBeInTheDocument();
  });

  it('el despachador sin el módulo no, y por URL vuelve a Inicio con un aviso, sin consultar la API', async () => {
    const { servidor } = montar('/configuracion', 'despacho@andes.example');
    expect(await screen.findByText(/No tienes acceso a este módulo/)).toBeInTheDocument();
    expect(servidor.urls.some((u) => u.includes(RUTA))).toBe(false);
  });
});

describe('formulario', () => {
  it('muestra los valores, guarda cambios y sincroniza el estado sin cambios pendientes', async () => {
    const { config } = montar();
    const telefono = await screen.findByLabelText('Teléfono de la central');
    expect(screen.getByLabelText('WhatsApp de la central')).toHaveValue('+56999900000');
    expect(screen.getByLabelText(/Plazo para confirmar/)).toHaveValue(24);
    expect(screen.getByText(/Entre 1 y 168/)).toBeInTheDocument();
    expect(screen.getByText('Parámetros activos')).toBeInTheDocument();

    const guardar = screen.getByRole('button', { name: 'Guardar cambios' });
    const descartar = screen.getByRole('button', { name: 'Descartar cambios' });
    expect(guardar).toBeDisabled();
    expect(descartar).toBeDisabled();

    await userEvent.type(telefono, '+56 2 2999 0000');
    expect(screen.getByText('Cambios sin guardar')).toBeInTheDocument();
    expect(guardar).toBeEnabled();
    expect(descartar).toBeEnabled();

    await userEvent.click(guardar);
    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    expect(config.cuerpos[0]).toMatchObject({
      telefono_central: '+56 2 2999 0000',
      confirmacion_antes_horas: 24,
      convenio_pase_max_fallos: 5,
    });
    expect(config.cuerpos[0]).not.toHaveProperty('modulo_cuentas');
    // Tras guardar el backend normaliza el teléfono y el formulario vuelve a quedar limpio.
    expect(telefono).toHaveValue('+56229990000');
    expect(screen.getByText('Parámetros activos')).toBeInTheDocument();
    expect(guardar).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
    expect(screen.queryByText('Cambios guardados.')).not.toBeInTheDocument();
  });

  it('descarta cambios locales sin llamar al servidor', async () => {
    const { config } = montar();
    const fallos = await screen.findByLabelText('Intentos fallidos antes del bloqueo');
    await userEvent.clear(fallos);
    await userEvent.type(fallos, '8');
    expect(screen.getByText('Cambios sin guardar')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }));
    expect(fallos).toHaveValue(5);
    expect(screen.getByText('Parámetros activos')).toBeInTheDocument();
    expect(config.cuerpos).toEqual([]);
  });

  it('valida teléfonos en formato E.164 en el cliente y enfoca el primer error', async () => {
    const { config } = montar();
    const telefono = await screen.findByLabelText('Teléfono de la central');
    await userEvent.type(telefono, '99990000');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(screen.getByText('Número en formato internacional, p. ej. +56912345678.')).toBeInTheDocument();
    expect(config.cuerpos).toEqual([]);
    await waitFor(() => expect(telefono).toHaveFocus());

    expect(validarTelefonoOpcional('')).toBeNull();
    expect(validarTelefonoOpcional('+569abc1234')).toBe('Número en formato internacional, p. ej. +56912345678.');
    expect(validarTelefonoOpcional('+56 (9) 1234-5678')).toBeNull();
  });

  it('fuera de rango no envía y explica el límite', async () => {
    const { config } = montar();
    const campo = await screen.findByLabelText(/Cierre de las «Sin confirmar»/);
    await userEvent.clear(campo);
    await userEvent.type(campo, '72');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(screen.getByText('Debe ser un número entero entre 1 y 48.')).toBeInTheDocument();
    expect(config.cuerpos).toEqual([]);
  });

  it.each([
    ['1', '60', true],
    ['1', '59', false],
  ])('con %s h de plazo, un plazo corto de %s min %s', async (horas, corto, rechaza) => {
    const { config } = montar();
    const plazo = await screen.findByLabelText(/Plazo para confirmar/);
    await userEvent.clear(plazo);
    await userEvent.type(plazo, horas);
    const campo = screen.getByLabelText('Plazo corto (minutos)');
    await userEvent.clear(campo);
    await userEvent.type(campo, corto);

    const resumen = screen.getByLabelText('Resumen del portal y vista previa');
    if (rechaza) {
      expect(within(resumen).getByText(/excede el plazo normal/)).toBeInTheDocument();
    }

    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    if (rechaza) {
      expect(screen.getByText('Debe ser menor que el plazo para confirmar (1 h = 60 min).')).toBeInTheDocument();
      expect(config.cuerpos).toEqual([]);
    } else {
      expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    }
  });

  it('el mínimo por conexión es 5', async () => {
    montar();
    expect(await screen.findByText(/Antispam del formulario público\. Entre 5 y 500\./)).toBeInTheDocument();
  });

  it('expone y guarda los parámetros del pase de convenio y muestra contexto del portal base', async () => {
    const { config } = montar('/configuracion', 'admin@andes.example', { moduloCuentas: false });
    expect(await screen.findByText(/Activo en tu portal base: controla los pases firmados/)).toBeInTheDocument();
    expect(screen.getByText('/solicitar/taxi-pacifico')).toBeInTheDocument();

    const vigencia = screen.getByLabelText('Vigencia del pase firmado (minutos)');
    const maxPersonas = screen.getByLabelText('Máximo de personas por solicitud');
    await userEvent.clear(vigencia);
    await userEvent.type(vigencia, '180');
    await userEvent.clear(maxPersonas);
    await userEvent.type(maxPersonas, '15');

    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText('Cambios guardados.')).toBeInTheDocument();
    expect(config.cuerpos[0]).toMatchObject({ convenio_pase_vigencia_min: 180, convenio_max_personas: 15 });
  });

  it('muestra la vista previa de respaldo de WhatsApp, copia enlace y nota de módulo activo', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    montar();
    const resumen = await screen.findByLabelText('Resumen del portal y vista previa');
    expect(within(resumen).getByText('Activo (cuentas propias)')).toBeInTheDocument();
    expect(within(resumen).getByText('/solicitar/transportes-andes')).toBeInTheDocument();
    expect(screen.getByText(/Tu empresa tiene el módulo de cuentas activo/)).toBeInTheDocument();

    await userEvent.click(within(resumen).getByRole('button', { name: 'Copiar enlace' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/solicitar/transportes-andes'));
    expect(await within(resumen).findByRole('button', { name: 'Enlace copiado' })).toBeInTheDocument();

    // Si WhatsApp queda vacío pero hay teléfono, WhatsApp usa el teléfono como respaldo.
    const telefono = screen.getByLabelText('Teléfono de la central');
    const whatsapp = screen.getByLabelText('WhatsApp de la central');
    await userEvent.type(telefono, '+56229990000');
    await userEvent.clear(whatsapp);
    expect(within(resumen).getByText(/\+56229990000 \(usa el teléfono\)/)).toBeInTheDocument();

    // Si ambos quedan vacíos, avisa que no se muestran botones.
    await userEvent.clear(telefono);
    expect(within(resumen).getByText(/Con ambos números vacíos no se muestran botones/)).toBeInTheDocument();
  });

  it('muestra el error del servidor en su campo', async () => {
    const { config } = montar();
    config.siguiente = { estado: 400, cuerpo: { whatsapp_central: ['Número en formato internacional, p. ej. +56912345678.'] } };
    const whatsapp = await screen.findByLabelText('WhatsApp de la central');
    await userEvent.clear(whatsapp);
    await userEvent.type(whatsapp, '+56911112222');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByText(/Número en formato internacional/)).toBeInTheDocument();
    expect(screen.queryByText('Cambios guardados.')).not.toBeInTheDocument();
  });

  it('un error sin campos muestra un aviso general descartable', async () => {
    const { config } = montar();
    config.siguiente = { estado: 500, cuerpo: {} };
    const telefono = await screen.findByLabelText('Teléfono de la central');
    await userEvent.type(telefono, '+56229990000');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar.');
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reintenta ante falla al cargar', async () => {
    const { servidor } = montar();
    servidor.fallar(`GET ${RUTA}`, 500);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    servidor.reparar(`GET ${RUTA}`);
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText('Teléfono de la central')).toBeInTheDocument();
  });
});
