// @vitest-environment jsdom
/** CC-28 (HU-86, CP-83): el cobro al finalizar en la app, según la política de la empresa. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorDelPago, esperado, evaluarCobro, requiereAprobacion, type Cobro, type ServicioCobro } from '../conductor/cobro';
import type { ViajeActivo } from '../navegacion';
import { AvanceViaje, type Pago } from './AvanceViaje';
import { MiTurno, type ResumenDelTurno } from './MiTurno';
import { ViajeAsignado } from './ViajeAsignado';

afterEach(cleanup);

function cobro(cambios: Partial<Cobro> = {}): Cobro {
  return {
    estado: 'FIJA',
    origen: 'PRECIO_FIJO',
    nombre: 'Aeropuerto → Providencia',
    fuente_km: null,
    por_calcular: null,
    al_terminar: false,
    tarifa: null,
    total: 23000,
    cobro_esperado: 23000,
    lineas: [
      { tipo: 'BASE', concepto: 'Aeropuerto → Providencia', monto: 20000, estado: 'APLICADO' },
      { tipo: 'RECARGO', concepto: 'Retiro en aeropuerto', monto: 3000, estado: 'APLICADO' },
    ],
    ajuste_conductor: 'CON_MOTIVO',
    tope_ajuste: 5000,
    motivos_ajuste: ['Tiempo de espera', 'Desvío pedido por el pasajero'],
    recargos_conductor: [],
    peajes: null,
    ajuste_pendiente: null,
    ...cambios,
  };
}

function viaje(c: Cobro | null, cambios: Partial<ViajeActivo> = {}): ViajeActivo {
  const punto = { direccion: 'Av. Providencia 1234', lat: -33.42, lon: -70.61 };
  return {
    id: 8,
    estado: 'PASAJERO_A_BORDO',
    pasajero: 'Ana Pérez',
    recogida_en: '2026-11-04T15:30:00Z',
    origen: punto,
    destino: punto,
    vuelo: null,
    tarifa: c ? c.cobro_esperado : null,
    cobro: c,
    convenio: false,
    hacia: punto,
    navegar_con: 'COORDENADAS',
    ...cambios,
  };
}

function montar(c: Cobro | null, servicio?: ServicioCobro, cambios: Partial<ViajeActivo> = {}) {
  const pagos: Pago[] = [];
  const avanzar = vi.fn(async (_accion: string, pago?: Pago) => {
    if (pago) pagos.push(pago);
    return null;
  });
  render(<AvanceViaje viaje={viaje(c, cambios)} avanzar={avanzar} servicioCobro={servicio} />);
  return { pagos, avanzar };
}

const finalizar = () => fireEvent.click(screen.getByRole('button', { name: 'Finalizar viaje' }));
const monto = () => screen.getByLabelText('Monto cobrado (CLP)') as HTMLInputElement;

describe('lógica del cobro', () => {
  it('suma recargos del conductor y peajes que paga el pasajero', () => {
    const c = cobro({
      recargos_conductor: [
        { id: 1, nombre: 'Silla de niño', tipo: 'FIJO', valor: 2000 },
        { id: 2, nombre: 'Maleta extra', tipo: 'POR_UNIDAD', valor: 1000 },
        { id: 3, nombre: 'Estacionamiento', tipo: 'COSTO_REAL', valor: 0 },
      ],
      peajes: { modo: 'COSTO_REAL', paga: 'PASAJERO', requiere_comprobante: true },
    });
    expect(esperado(c, [{ recargo: 1 }, { recargo: 2, cantidad: 3 }, { recargo: 3, monto: 1500 }], 2500)).toBe(23000 + 2000 + 3000 + 1500 + 2500);
    expect(esperado({ ...c, peajes: { ...c.peajes!, paga: 'EMPRESA' } }, [], 2500)).toBe(23000);
  });

  it('valida el pago según la política', () => {
    expect(errorDelPago(cobro({ ajuste_conductor: 'NINGUNO' }), 25000, 23000, '')).toBe('El monto debe ser $23.000.');
    expect(errorDelPago(cobro(), 25000, 23000, '')).toBe('Elige el motivo del cambio de monto.');
    expect(errorDelPago(cobro(), 25000, 23000, 'Tiempo de espera')).toBeNull();
    expect(errorDelPago(cobro({ ajuste_conductor: 'LIBRE' }), 25000, 23000, '')).toBeNull();
    expect(errorDelPago(cobro({ estado: 'POR_CALCULAR' }), 9000, 0, '')).toBeNull();
    expect(requiereAprobacion(cobro(), 29000, 23000)).toBe(true);
    expect(requiereAprobacion(cobro(), 27000, 23000)).toBe(false);
    const peajes = cobro({ peajes: { modo: 'COSTO_REAL', paga: 'PASAJERO', requiere_comprobante: true } });
    expect(evaluarCobro(peajes, 26000, '', [], '3.000', null).error).toBe('Agrega la foto del comprobante de los peajes.');
    expect(evaluarCobro(peajes, 26000, '', [], '3000', 'comprobantes/1/8/a.png').datos).toEqual({ peajes_reales: 3000, comprobante: 'comprobantes/1/8/a.png' });
    expect(evaluarCobro(cobro({ al_terminar: true, estado: 'ESTIMADA' }), 1000, '', [], '', null).error).toBe('Calcula el precio final antes de cobrar.');
  });
});

describe('finalizar con tarifa', () => {
  it('muestra lo que corresponde con su desglose y lo cobra', async () => {
    const { pagos } = montar(cobro());
    const seccion = screen.getByRole('region', { name: 'A cobrar' });
    expect(within(seccion).getByText('$23.000')).toBeTruthy();
    expect(within(seccion).getByText('Retiro en aeropuerto')).toBeTruthy();
    expect(monto().value).toBe('23000');
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 23000 }]));
  });

  it('sin ajuste permitido no hay campo ni botón: el total va fijo', () => {
    montar(cobro({ ajuste_conductor: 'NINGUNO' }));
    expect((monto().closest('.login-campo') as HTMLElement).hidden).toBe(true);
    expect(screen.queryByRole('button', { name: 'Cobré otro monto' })).toBeNull();
  });

  it('libre: el campo del monto se ve como antes', () => {
    montar(cobro({ ajuste_conductor: 'LIBRE' }));
    expect((monto().closest('.login-campo') as HTMLElement).hidden).toBe(false);
    expect(screen.queryByRole('button', { name: 'Cobré otro monto' })).toBeNull();
  });

  it('con motivo: el total va fijo y «Cobré otro monto» pide el motivo y avisa si supera el tope', async () => {
    const { pagos } = montar(cobro());
    expect((monto().closest('.login-campo') as HTMLElement).hidden).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cobré otro monto' }));
    expect((monto().closest('.login-campo') as HTMLElement).hidden).toBe(false);
    fireEvent.change(monto(), { target: { value: '30.000' } });
    expect(screen.getByText(/Supera el tope de \$5\.000/)).toBeTruthy();
    finalizar();
    expect(await screen.findByText('Elige el motivo del cambio de monto.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Motivo del cambio de monto'), { target: { value: 'Tiempo de espera' } });
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 30000, motivo: 'Tiempo de espera' }]));
  });

  it('volver al monto calculado lo deja como estaba', () => {
    montar(cobro());
    fireEvent.click(screen.getByRole('button', { name: 'Cobré otro monto' }));
    fireEvent.change(monto(), { target: { value: '30.000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Volver al monto calculado' }));
    expect(monto().value).toBe('23000');
    expect((monto().closest('.login-campo') as HTMLElement).hidden).toBe(true);
  });

  it('los recargos de monto definido son botones con su monto', async () => {
    const { pagos } = montar(cobro({ recargos_conductor: [{ id: 5, nombre: 'Mascota', tipo: 'FIJO', valor: 2000 }] }));
    const boton = screen.getByRole('button', { name: '+ Mascota $2.000' });
    fireEvent.click(boton);
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'A cobrar' })).getByText('$25.000')).toBeTruthy();
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 25000, recargos: [{ recargo: 5 }] }]));
  });

  it('un recargo del conductor sube el total y se envía', async () => {
    const { pagos } = montar(cobro({ recargos_conductor: [{ id: 4, nombre: 'Maleta extra', tipo: 'POR_UNIDAD', valor: 1000 }] }));
    fireEvent.change(screen.getByLabelText('Maleta extra ($1.000 c/u)'), { target: { value: '2' } });
    expect(monto().value).toBe('25000');
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 25000, recargos: [{ recargo: 4, cantidad: 2 }] }]));
  });

  it('peajes de costo real con la foto del comprobante', async () => {
    const subirFoto = vi.fn(async () => 'comprobantes/1/8/foto.png');
    const { pagos } = montar(cobro({ peajes: { modo: 'COSTO_REAL', paga: 'PASAJERO', requiere_comprobante: true } }), { calcularPrecioFinal: async () => null, subirFoto });
    fireEvent.change(screen.getByLabelText('Monto de los peajes'), { target: { value: '3000' } });
    expect(monto().value).toBe('26000');
    finalizar();
    expect(await screen.findByText('Agrega la foto del comprobante de los peajes.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Foto del comprobante'), { target: { files: [new File(['x'], 'boleta.png', { type: 'image/png' })] } });
    expect(await screen.findByText('Comprobante guardado.')).toBeTruthy();
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 26000, peajes_reales: 3000, comprobante: 'comprobantes/1/8/foto.png' }]));
  });

  it('con los km del GPS: calcula el precio final y lo deja para cobrar', async () => {
    const calcularPrecioFinal = vi.fn(async () => cobro({ cobro_esperado: 14500, total: 14500, lineas: [{ tipo: 'BASE', concepto: 'Regla general', monto: 14500, estado: 'APLICADO' }] }));
    const { pagos } = montar(cobro({ estado: 'ESTIMADA', al_terminar: true, tarifa: '$1.500 + $700 por km', lineas: [] }), { calcularPrecioFinal, subirFoto: async () => '' });
    expect(screen.getByText(/Tarifa: \$1\.500 \+ \$700 por km/)).toBeTruthy();
    finalizar();
    expect(await screen.findByText('Calcula el precio final antes de cobrar.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Calcular precio final' }));
    await waitFor(() => expect(monto().value).toBe('14500'));
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 14500 }]));
  });

  it('por calcular deja ingresar lo cobrado', async () => {
    const { pagos } = montar(cobro({ estado: 'POR_CALCULAR', por_calcular: 'Faltan los km del viaje.', lineas: [], cobro_esperado: 0 }));
    expect(screen.getByText(/Faltan los km del viaje\./)).toBeTruthy();
    fireEvent.change(monto(), { target: { value: '9000' } });
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 9000 }]));
  });

  it('el ajuste en espera y el rechazado lo dicen', () => {
    montar(cobro({ ajuste_pendiente: { linea: 3, monto: 8000, estado: 'PENDIENTE_APROBACION', motivo_resolucion: null, espera_hasta: '2026-11-04T15:40:00Z' } }));
    expect(screen.getByText(/espera la aprobación de la central/)).toBeTruthy();
    cleanup();
    montar(cobro({ ajuste_pendiente: { linea: 3, monto: 8000, estado: 'RECHAZADO', motivo_resolucion: 'No hubo espera', espera_hasta: '2026-11-04T15:40:00Z' } }));
    expect(screen.getByText(/rechazó el ajuste: No hubo espera\. Cobra \$23\.000/)).toBeTruthy();
  });

  it('sin tarifa sigue como antes', async () => {
    const { pagos } = montar(null, undefined, { tarifa: 15000 });
    expect(screen.getByText('Tarifa informada')).toBeTruthy();
    finalizar();
    await waitFor(() => expect(pagos).toEqual([{ metodo: 'EFECTIVO', monto: 15000 }]));
  });
});

describe('asignación y «Mi turno»', () => {
  const asignacion = {
    asignacion: 1,
    viaje: 8,
    pasajero: 'Ana Pérez',
    origen: { direccion: 'A', lat: 0, lon: 0 },
    destino: { direccion: 'B', lat: 0, lon: 0 },
    recogida_en: '2026-11-04T15:30:00Z',
    tarifa: 23000,
    vuelo: null,
    vence_en: new Date(Date.now() + 60_000).toISOString(),
  };

  it('la asignación muestra el precio y su origen', () => {
    render(<ViajeAsignado asignacion={{ ...asignacion, cobro: cobro() }} />);
    expect(screen.getByText('$23.000 · Precio por ruta')).toBeTruthy();
    cleanup();
    render(<ViajeAsignado asignacion={{ ...asignacion, cobro: cobro({ estado: 'ESTIMADA', al_terminar: true, tarifa: '$1.500 + $700 por km' }) }} />);
    expect(screen.getByText('Según los km: $1.500 + $700 por km')).toBeTruthy();
  });

  it('«Mi turno» muestra lo que debía cobrarse y los ajustes', async () => {
    const resumen: ResumenDelTurno = {
      en_turno: true,
      inicio: '2026-11-04T12:00:00Z',
      fin: null,
      viajes: [
        { id: 8, finalizado_en: '2026-11-04T15:30:00Z', origen: 'A', destino: 'B', monto: 25000, metodo: 'EFECTIVO', cerrado_por_central: false, debia: 23000, ajustes: 2000, ajuste_pendiente: true },
      ],
      totales: [{ metodo: 'EFECTIVO', viajes: 1, monto: 25000 }],
      total: 25000,
      total_debia: 23000,
      total_ajustes: 2000,
    };
    render(<MiTurno cargar={async () => resumen} volver={() => undefined} />);
    expect(await screen.findByText('Según la tarifa')).toBeTruthy();
    expect(screen.getByText('Tarifa $23.000 · ajuste +$2.000 (en espera de aprobación)')).toBeTruthy();
  });
});
