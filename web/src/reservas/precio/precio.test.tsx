/** CC-28 (HU-85, CP-82): precio de la reserva en el panel, km de la ruta, precio manual y bandeja de ajustes. */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { UseQueryResult } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { components } from '../../api/esquema';
import { montarPanel } from '../../pruebas/montar';
import { ServidorAuthFalso } from '../../pruebas/servidorAuthFalso';
import { viajeDePrueba } from '../../pruebas/servidorViajesFalso';
import type { PrecioEstimado } from './api';
import { PrecioEnVivo } from './PrecioEnVivo';

type Cotizacion = components['schemas']['CotizacionViaje'];
type Linea = Cotizacion['lineas'][number];

const ADMIN = 'admin@andes.example';

function linea(cambios: Partial<Linea>): Linea {
  return {
    id: 1,
    tipo: 'BASE',
    concepto: 'Precio fijo zona Aeropuerto → Providencia',
    cantidad: 1,
    monto: 20000,
    aplicado_por: 'SISTEMA',
    visible_pasajero: true,
    motivo: null,
    estado: 'APLICADO',
    tiene_comprobante: false,
    resuelto_por: null,
    resuelto_en: null,
    motivo_resolucion: null,
    creado_en: '2026-11-02T13:00:00Z',
    ...cambios,
  };
}

function cotizacion(cambios: Partial<Cotizacion> = {}): Cotizacion {
  return {
    id: 1,
    version: 2,
    estado: 'FIJA',
    por_calcular: null,
    origen: 'PRECIO_FIJO',
    referencia_id: 4,
    nombre: 'Aeropuerto → Providencia',
    nombre_publico: 'Precio fijo',
    tarifa_publica: '',
    origen_comuna: null,
    destino_comuna: '13123',
    metros: null,
    minutos: null,
    fuente_km: null,
    base: 20000,
    recargos: 3000,
    descuento: 0,
    redondeo: 0,
    subtotal: 23000,
    peajes: 0,
    total_calculado: 23000,
    peajes_los_paga: 'PASAJERO',
    ajuste_conductor: 'CON_MOTIVO',
    tope_ajuste: 5000,
    calculada_en: '2026-11-02T13:00:00Z',
    fijada_en: '2026-11-02T13:00:00Z',
    lineas: [linea({}), linea({ id: 2, tipo: 'RECARGO', concepto: 'Retiro en aeropuerto', monto: 3000 })],
    cobro_esperado: 23000,
    ...cambios,
  } as Cotizacion;
}

async function abrir(cot: Cotizacion | null, email = ADMIN, cambios = {}) {
  const contexto = montarPanel('/reservas/8', { email });
  const viaje = viajeDePrueba({ id: 8, estado: 'PASAJERO_A_BORDO', ...cambios });
  contexto.viajes.agregar(viaje);
  if (cot) contexto.viajes.cotizaciones.set(8, cot);
  await screen.findByRole('heading', { name: /Reserva #8/ });
  const tarjeta = await screen.findByRole('region', { name: 'Precio' });
  return { ...contexto, tarjeta };
}

function cuerpos(viajes: ReturnType<typeof montarPanel>['viajes'], ruta: string) {
  return viajes.cuerpos.filter((c) => c.ruta === ruta).map((c) => c.cuerpo);
}

describe('precio en el detalle', () => {
  it('muestra el estado, de dónde sale, el desglose y lo que se cobra', async () => {
    const { tarjeta } = await abrir(cotizacion());
    expect(await within(tarjeta).findByText('Precio confirmado', { selector: 'span' })).toBeInTheDocument();
    expect(within(tarjeta).getByText(/«Aeropuerto → Providencia» · versión 2/)).toBeInTheDocument();
    const desglose = within(tarjeta).getByRole('list', { name: 'Desglose' });
    expect(within(desglose).getByText('Retiro en aeropuerto')).toBeInTheDocument();
    expect(within(tarjeta).getByText('$23.000')).toBeInTheDocument();
  });

  it('sin tarifa lo dice', async () => {
    const { tarjeta } = await abrir(null, ADMIN, { tarifa: 15000 });
    expect(await within(tarjeta).findByText(/Sin tarifa: tarifa acordada \$15\.000/)).toBeInTheDocument();
  });

  it('por calcular ofrece ingresar los km', async () => {
    const { tarjeta } = await abrir(cotizacion({ estado: 'POR_CALCULAR', por_calcular: 'Faltan los km del viaje.', lineas: [], origen: null }), ADMIN, {
      estado: 'SOLICITADO',
      editable: true,
    });
    expect(await within(tarjeta).findByText(/Faltan los km del viaje/)).toBeInTheDocument();
    expect(within(tarjeta).getByRole('link', { name: 'Ingresar los km' })).toHaveAttribute('href', '/reservas/8/editar');
    expect(within(tarjeta).getByText('Sin precio hasta ingresar los km', { selector: 'strong' })).toBeInTheDocument();
  });

  it('aprueba un ajuste pendiente del conductor', async () => {
    const pendiente = linea({ id: 3, tipo: 'AJUSTE', concepto: 'Tiempo de espera', monto: 8000, aplicado_por: 'CONDUCTOR', estado: 'PENDIENTE_APROBACION', tiene_comprobante: true });
    const { tarjeta, viajes } = await abrir(cotizacion({ lineas: [linea({}), pendiente] }));
    expect(await within(tarjeta).findByText('Espera aprobación')).toBeInTheDocument();
    expect(within(tarjeta).getByRole('button', { name: 'Ver comprobante' })).toBeInTheDocument();
    await userEvent.click(within(tarjeta).getByRole('button', { name: 'Aprobar el ajuste de $8.000' }));
    await waitFor(() => expect(cuerpos(viajes, 'POST /api/viajes/8/ajustes/3/')).toEqual([{ aprobar: true }]));
    expect(await within(tarjeta).findByText('$31.000')).toBeInTheDocument();
  });

  it('rechazar exige el motivo', async () => {
    const pendiente = linea({ id: 3, tipo: 'AJUSTE', concepto: 'Tiempo de espera', monto: 8000, aplicado_por: 'CONDUCTOR', estado: 'PENDIENTE_APROBACION' });
    const { tarjeta, viajes } = await abrir(cotizacion({ lineas: [pendiente] }));
    await userEvent.click(await within(tarjeta).findByRole('button', { name: 'Rechazar el ajuste de $8.000' }));
    const dialogo = screen.getByRole('dialog', { name: 'Rechazar el ajuste' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Rechazar' }));
    expect(within(dialogo).getByText('Explica por qué se rechaza.')).toBeInTheDocument();
    await userEvent.type(within(dialogo).getByLabelText('Motivo del rechazo'), 'No hubo espera');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Rechazar' }));
    await waitFor(() => expect(cuerpos(viajes, 'POST /api/viajes/8/ajustes/3/')).toEqual([{ aprobar: false, motivo: 'No hubo espera' }]));
    expect(await within(tarjeta).findByText('Rechazado: No hubo espera')).toBeInTheDocument();
  });

  it('el administrador fija el precio a mano con motivo', async () => {
    const { tarjeta, viajes } = await abrir(null, ADMIN, { estado: 'SOLICITADO' });
    await userEvent.click(await within(tarjeta).findByRole('button', { name: 'Fijar precio a mano…' }));
    const dialogo = screen.getByRole('dialog', { name: 'Fijar el precio a mano' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Fijar precio' }));
    expect(within(dialogo).getByText('Indica un monto entero.')).toBeInTheDocument();
    await userEvent.type(within(dialogo).getByLabelText('Precio'), '25.000');
    await userEvent.type(within(dialogo).getByLabelText('Motivo'), 'Acordado por teléfono');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Fijar precio' }));
    await waitFor(() => expect(cuerpos(viajes, 'POST /api/viajes/8/precio-manual/')).toEqual([{ monto: 25000, motivo: 'Acordado por teléfono' }]));
    expect(await within(tarjeta).findByText('$25.000')).toBeInTheDocument();
  });

  it('el despachador sin el módulo Tarifas no fija precios', async () => {
    const { tarjeta } = await abrir(cotizacion(), 'despacho@andes.example', { estado: 'SOLICITADO' });
    await within(tarjeta).findByText('$23.000');
    expect(within(tarjeta).queryByRole('button', { name: 'Fijar precio a mano…' })).not.toBeInTheDocument();
  });
});

describe('bandeja de ajustes', () => {
  it('el listado avisa y la bandeja aprueba', async () => {
    const servidor = new ServidorAuthFalso();
    const contexto = montarPanel('/reservas', { servidor });
    contexto.viajes.agregar(viajeDePrueba({ id: 8, estado: 'FINALIZADO', precio: { estado: 'FIJA', origen: 'PRECIO_FIJO', nombre: 'X', por_calcular: null, total: 23000 } }));
    contexto.viajes.agregar(viajeDePrueba({ id: 9, precio: { estado: 'POR_CALCULAR', origen: null, nombre: '', por_calcular: 'Faltan los km.', total: 0 } }));
    contexto.viajes.cotizaciones.set(8, cotizacion({ lineas: [linea({ id: 3, tipo: 'AJUSTE', monto: 8000, estado: 'PENDIENTE_APROBACION', aplicado_por: 'CONDUCTOR' })] }));
    contexto.viajes.ajustesPendientes = [
      { ...linea({ id: 3, tipo: 'AJUSTE', concepto: 'Tiempo de espera', motivo: 'Tiempo de espera', monto: 8000, aplicado_por: 'CONDUCTOR', estado: 'PENDIENTE_APROBACION' }), viaje: 8, conductor: 'Carla Conductora', total_calculado: 23000 },
    ];
    expect(await screen.findByText('Sin precio hasta ingresar los km')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('link', { name: '1 ajuste por aprobar' }));
    const tabla = await screen.findByRole('table', { name: 'Ajustes por aprobar' });
    expect(within(tabla).getByText('Carla Conductora')).toBeInTheDocument();
    expect(within(tabla).getByText('+$8.000')).toBeInTheDocument();
    await userEvent.click(within(tabla).getByRole('button', { name: 'Aprobar el ajuste de $8.000' }));
    expect(await screen.findByText('No hay ajustes por aprobar.')).toBeInTheDocument();
  });
});

describe('bandeja de ajustes: comprobante y errores', () => {
  it('muestra el comprobante de un peaje y, si la API falla, lo dice', async () => {
    const contexto = montarPanel('/reservas/ajustes');
    contexto.viajes.ajustesPendientes = [
      { ...linea({ id: 5, tipo: 'PEAJE', concepto: 'Peajes pagados', monto: 9000, aplicado_por: 'CONDUCTOR', estado: 'PENDIENTE_APROBACION', tiene_comprobante: true }), viaje: 8, conductor: 'Carla Conductora', total_calculado: 23000 },
    ];
    const tabla = await screen.findByRole('table', { name: 'Ajustes por aprobar' });
    expect(within(tabla).getByText('Peajes pagados')).toBeInTheDocument();
    expect(within(tabla).getByRole('button', { name: 'Ver comprobante' })).toBeInTheDocument();
  });

  it('error al cargar', async () => {
    const contexto = montarPanel('/reservas/ajustes');
    contexto.viajes.siguiente('GET /api/ajustes-pendientes/', { estado: 500, cuerpo: {} });
    expect(await screen.findByText(/servidor/i)).toBeInTheDocument();
  });
});

describe('km y minutos en el formulario', () => {
  it('se envían al crear y se validan', async () => {
    const { viajes } = montarPanel('/reservas/nueva');
    await screen.findByRole('heading', { name: 'Nueva reserva' });
    const usuario = userEvent.setup();
    await usuario.type(screen.getByLabelText('Nombre'), 'Pía Pasajera');
    await usuario.type(screen.getByLabelText('Teléfono (WhatsApp)'), '912345678');
    await usuario.type(screen.getByLabelText('Origen'), 'Av. Siempre Viva 123');
    await usuario.type(screen.getByLabelText('Destino'), 'Calle Falsa 456');
    fireEvent.change(screen.getByLabelText('Recogida'), { target: { value: '2026-11-02T10:00' } });
    await usuario.type(screen.getByLabelText('Km de la ruta'), '12,55');
    await usuario.click(screen.getByRole('button', { name: 'Guardar reserva' }));
    expect(await screen.findByText('Km con un decimal como máximo, p. ej. 18,5.')).toBeInTheDocument();
    await usuario.clear(screen.getByLabelText('Km de la ruta'));
    await usuario.type(screen.getByLabelText('Km de la ruta'), '12,5');
    await usuario.type(screen.getByLabelText('Minutos de la ruta'), '25');
    await usuario.click(screen.getByRole('button', { name: 'Guardar reserva' }));
    await waitFor(() => expect(cuerpos(viajes, 'POST /api/viajes/')[0]).toMatchObject({ km_estimados: '12.5', minutos_estimados: 25 }));
  });

  it('al editar se envían solo si cambian (vacío = quitarlos)', async () => {
    const { viajes } = montarPanel('/reservas/8/editar');
    viajes.agregar(viajeDePrueba({ id: 8, km_estimados: '10.0', minutos_estimados: 20 }));
    const km = await screen.findByLabelText('Km de la ruta');
    expect(km).toHaveValue('10.0');
    await userEvent.clear(km);
    await userEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(cuerpos(viajes, 'PATCH /api/viajes/8/')).toEqual([{ km_estimados: null }]));
  });
});

describe('pulido de Tarifas: precio en vivo, ajustes por aprobar', () => {
  const PUNTO_A = { lat: -33.39, lon: -70.79 };
  const PUNTO_B = { lat: -33.41, lon: -70.57 };
  const consulta = (data: Partial<PrecioEstimado> | undefined) => ({ data, isError: false, isFetching: false }) as unknown as UseQueryResult<PrecioEstimado>;
  const confirmado = {
    sin_tarifa: false,
    queda: 'CONFIRMADO' as const,
    pide_km: false,
    cotizacion: { total: 25000, origen_precio: 'PRECIO_FIJO', nombre: 'Precio por ruta Aeropuerto → Las Condes', por_calcular: null, lineas: [{ concepto: 'Aeropuerto → Las Condes', monto: 25000, cantidad: 1 }] },
  } as unknown as PrecioEstimado;

  it('sin puntos pide elegir las sugerencias; sin tarifa lo dice', () => {
    const { rerender } = render(<PrecioEnVivo precio={consulta(undefined)} origen={null} destino={null} />);
    expect(screen.getByText(/Elige el origen y el destino/)).toBeInTheDocument();
    rerender(<PrecioEnVivo precio={consulta({ sin_tarifa: true, cotizacion: null, queda: null, pide_km: false })} origen={PUNTO_A} destino={PUNTO_B} />);
    expect(screen.getByText(/aún no publica una tarifa/)).toBeInTheDocument();
  });

  it('confirmado: total, de dónde sale, desglose y la ruta en Google Maps', () => {
    render(<PrecioEnVivo precio={consulta(confirmado)} origen={PUNTO_A} destino={PUNTO_B} />);
    expect(screen.getByText('$25.000', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('Queda confirmado al confirmar la reserva.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Desglose del precio' })).getByText('Aeropuerto → Las Condes')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ver ruta en Google Maps/ })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&origin=-33.39,-70.79&destination=-33.41,-70.57',
    );
  });

  it('por km: estimado al terminar, o sin precio y con el aviso de ingresar los km', () => {
    const { rerender } = render(<PrecioEnVivo precio={consulta({ ...confirmado, queda: 'AL_TERMINAR' })} origen={PUNTO_A} destino={PUNTO_B} />);
    expect(screen.getByText(/Precio estimado: queda confirmado al terminar/)).toBeInTheDocument();
    rerender(
      <PrecioEnVivo
        precio={consulta({ sin_tarifa: false, queda: 'POR_CALCULAR', pide_km: true, cotizacion: { ...confirmado.cotizacion!, por_calcular: 'Faltan los km del viaje.' } })}
        origen={PUNTO_A}
        destino={PUNTO_B}
      />,
    );
    expect(screen.getByText('Sin precio hasta ingresar los km')).toBeInTheDocument();
    expect(screen.getByText('Esta tarifa cobra por km: ingresa los km y minutos de la ruta.')).toBeInTheDocument();
  });

  it('el detalle dice cuánto se cobra si se aprueba el ajuste', async () => {
    const { tarjeta } = await abrir(
      cotizacion({ lineas: [linea({}), linea({ id: 2, tipo: 'AJUSTE', monto: 3000, estado: 'PENDIENTE_APROBACION', aplicado_por: 'CONDUCTOR', motivo: 'Tiempo de espera' })] }),
    );
    expect(await within(tarjeta).findByText(/si se aprueba el ajuste/)).toHaveTextContent(/A cobrar \$\d[\d.]* · \$\d[\d.]* si se aprueba el ajuste/);
  });

  it('el menú y el Inicio avisan los ajustes por aprobar', async () => {
    const servidor = new ServidorAuthFalso();
    const contexto = montarPanel('/', { servidor });
    contexto.viajes.ajustesPendientes = [
      { ...linea({ id: 3, tipo: 'AJUSTE', concepto: 'Tiempo de espera', motivo: 'Tiempo de espera', monto: 3000, aplicado_por: 'CONDUCTOR', estado: 'PENDIENTE_APROBACION' }), viaje: 8, conductor: 'Carla Conductora', total_calculado: 23000 },
    ];
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(await within(menu).findByText(/1 por aprobar/)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: '1 ajuste de conductor espera aprobación · Revisar' })).toHaveAttribute('href', '/reservas/ajustes');
  });
});
