/** HU-01 / CC-20: indicadores, accesos rápidos operativos y bloque administrativo de Inicio. */

import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { montarPanel } from '../pruebas/montar';
import { ServidorCajaFalso } from '../pruebas/servidorCajaFalso';

class SocketFalso {
  static creados: SocketFalso[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((evento: { data: string }) => void) | null = null;
  onclose: ((evento: { code: number }) => void) | null = null;
  readonly url: string;
  readonly protocolos: string[];
  cerrado = false;
  constructor(url: string, protocolos: string[]) {
    this.url = url;
    this.protocolos = protocolos;
    SocketFalso.creados.push(this);
  }
  close() {
    this.cerrado = true;
  }
}

const delIndicadores = () => SocketFalso.creados.filter((s) => s.url.endsWith('/ws/indicadores/'));
const POR_ESTADO = ['PENDIENTE_CONFIRMACION', 'SOLICITADO', 'ASIGNADO', 'ACEPTADO', 'EN_CAMINO', 'EN_ZONA', 'PASAJERO_A_BORDO', 'FINALIZADO', 'CANCELADO'] as const;

function indicadores(
  solicitadas: number,
  enLinea: number,
  extras: { vuelosTotal?: number; vuelosConAlerta?: number; conveniosEnRevision?: number; turnosPorCerrar?: number } = {},
) {
  return {
    fecha: '2026-07-15',
    sin_confirmar: 0,
    reservas: { total: solicitadas, por_estado: POR_ESTADO.map((estado) => ({ estado, cantidad: estado === 'SOLICITADO' ? solicitadas : 0 })) },
    vehiculos: { en_linea: enLinea + 1, en_linea_con_senal: enLinea, en_linea_sin_senal: 1, fuera_de_linea: 3 },
    vuelos: { total: extras.vuelosTotal ?? 6, con_alerta: extras.vuelosConAlerta ?? 2 },
    convenios_en_revision: extras.conveniosEnRevision ?? 0,
    turnos_por_cerrar: extras.turnosPorCerrar ?? 0,
  };
}

function montar(valor = indicadores(2, 1), email = 'despacho@andes.example') {
  const contexto = montarPanel('/', { email });
  contexto.viajes.indicadores = valor;
  return contexto;
}

beforeEach(() => {
  SocketFalso.creados = [];
  vi.stubGlobal('WebSocket', SocketFalso);
});

describe('indicadores e Inicio (HU-01 / CC-20)', () => {
  it('muestra KPIs navegables (flota y vuelos de hoy), flujo por estado y accesos rápidos operativos sin duplicaciones', async () => {
    montar();
    const kpis = await screen.findByRole('list', { name: 'Indicadores operativos' });
    const conSenal = within(kpis).getByRole('link', { name: /En línea con señal/ });
    const sinSenal = within(kpis).getByRole('link', { name: /En línea sin señal/ });
    const fueraDeLinea = within(kpis).getByRole('link', { name: /Vehículos fuera de línea/ });
    const vuelosHoy = within(kpis).getByRole('link', { name: /Vuelos de hoy/ });

    expect(conSenal).toHaveTextContent('1');
    expect(conSenal).toHaveAttribute('href', '/mapa');
    expect(sinSenal).toHaveTextContent('1');
    expect(sinSenal).toHaveAttribute('href', '/mapa');
    expect(fueraDeLinea).toHaveTextContent('3');
    expect(fueraDeLinea).toHaveAttribute('href', '/mapa');
    expect(vuelosHoy).toHaveTextContent('6');
    expect(vuelosHoy).toHaveTextContent('2 con demora o alerta');
    expect(vuelosHoy).toHaveAttribute('href', '/vuelos-de-hoy');
    expect(screen.queryByText('Reservas del día')).not.toBeInTheDocument();

    const lista = screen.getByRole('list', { name: 'Reservas del día por estado' });
    expect(within(lista).getAllByRole('listitem')).toHaveLength(9);
    const solicitado = within(lista).getByRole('link', { name: /Solicitado/ });
    expect(solicitado).toHaveTextContent('2');
    expect(solicitado).toHaveAttribute('href', '/reservas?fecha=2026-07-15&estado=SOLICITADO');
    expect(solicitado).toHaveAttribute('data-activo', 'true');
    expect(within(lista).getByRole('link', { name: /Finalizado/ })).toHaveAttribute('data-activo', 'false');
    expect(screen.getByRole('heading', { name: 'Flujo de reservas hoy' })).toBeInTheDocument();
    expect(screen.getByText('2 reservas en total')).toBeInTheDocument();
    expect(screen.getByText('Módulo de convenios activo')).toBeInTheDocument();

    const atajos = screen.getByRole('list', { name: 'Accesos rápidos de gestión' });
    expect(within(atajos).getByRole('link', { name: /Sin asignar/ })).toHaveAttribute('data-alerta', 'aviso');
    expect(within(atajos).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/reservas?estado=SOLICITADO',
      '/mapa',
      '/vuelos-de-hoy',
      '/chat',
      '/reservas/contingencia',
    ]);
    expect(within(atajos).queryByText('Reservas de hoy')).not.toBeInTheDocument();
    expect(within(atajos).queryByText('Por confirmar')).not.toBeInTheDocument();
    expect(within(atajos).queryByText('Próximas')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Gestión administrativa' })).not.toBeInTheDocument();
  });

  it('para ADMINISTRADOR enlaza vehículos fuera de línea a /conductores y muestra Gestión administrativa con contadores', async () => {
    const { servidor, router } = montar(
      indicadores(3, 2, { vuelosTotal: 4, vuelosConAlerta: 0, conveniosEnRevision: 2, turnosPorCerrar: 5 }),
      'admin@andes.example',
    );
    new ServidorCajaFalso(servidor);

    const kpis = await screen.findByRole('list', { name: 'Indicadores operativos' });
    expect(within(kpis).getByRole('link', { name: /Vehículos fuera de línea/ })).toHaveAttribute('href', '/conductores');
    expect(within(kpis).getByRole('link', { name: /Vuelos de hoy/ })).toHaveTextContent('Sin demoras ni alertas');

    const admin = screen.getByRole('list', { name: 'Gestión administrativa' });
    const convenios = within(admin).getByRole('link', { name: /Convenios en revisión/ });
    const turnos = within(admin).getByRole('link', { name: /Turnos por cuadrar/ });
    expect(convenios).toHaveAttribute('href', '/convenios');
    expect(convenios).toHaveTextContent('2');
    expect(convenios).toHaveAttribute('data-pendiente', 'true');
    expect(turnos).toHaveAttribute('href', '/cierre-caja');
    expect(turnos).toHaveTextContent('5');
    expect(turnos).toHaveAttribute('data-pendiente', 'true');

    await userEvent.click(turnos);
    expect(await screen.findByRole('heading', { level: 1, name: 'Cierre de caja' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/caja');
  });

  it('se conecta con el access como subprotocolo', async () => {
    montar();
    await waitFor(() => expect(delIndicadores()).toHaveLength(1));
    expect(delIndicadores()[0].protocolos[0]).toBe('flotaagil');
    expect(delIndicadores()[0].protocolos[1]).toBeTruthy();
  });

  it('un aviso actualiza los números sin recargar', async () => {
    const { viajes } = montar();
    await screen.findByText('En línea con señal');
    await waitFor(() => expect(delIndicadores()).toHaveLength(1));
    act(() => delIndicadores()[0].onopen?.());
    expect(await screen.findByText('En vivo')).toBeInTheDocument();
    viajes.indicadores = indicadores(7, 4, { vuelosTotal: 9, vuelosConAlerta: 1 });
    act(() => delIndicadores()[0].onmessage?.({ data: '{"tipo":"cambio"}' }));
    await waitFor(() => expect(screen.getByText('7 reservas en total')).toBeInTheDocument());
    expect(screen.getByText('En línea con señal').parentElement).toHaveTextContent('4');
    const kpis = screen.getByRole('list', { name: 'Indicadores operativos' });
    expect(within(kpis).getByRole('link', { name: /Vuelos de hoy/ })).toHaveTextContent('9');
    expect(within(kpis).getByRole('link', { name: /Vuelos de hoy/ })).toHaveTextContent('1 con demora o alerta');
  });

  it('al perder la conexión lo dice y sigue mostrando los datos', async () => {
    montar();
    await screen.findByText('En línea con señal');
    await waitFor(() => expect(delIndicadores()).toHaveLength(1));
    act(() => delIndicadores()[0].onclose?.({ code: 1006 }));
    expect(await screen.findByText(/Reconectando/)).toBeInTheDocument();
    expect(screen.getByText('En línea con señal')).toBeInTheDocument();
  });

  it('con el access vencido (4401) renueva y se reconecta al instante', async () => {
    montar();
    await waitFor(() => expect(delIndicadores()).toHaveLength(1));
    act(() => delIndicadores()[0].onclose?.({ code: 4401 }));
    await waitFor(() => expect(delIndicadores()).toHaveLength(2));
  });

  it('una falla de carga ofrece reintentar', async () => {
    const { viajes } = montar();
    viajes.siguiente('GET /api/indicadores/', { estado: 500, cuerpo: {} });
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('En línea con señal')).toBeInTheDocument();
  });

  it('al salir de Inicio cierra la conexión', async () => {
    const { router } = montar();
    await waitFor(() => expect(delIndicadores()).toHaveLength(1));
    await act(async () => {
      await router.navigate('/reservas');
    });
    await waitFor(() => expect(delIndicadores()[0].cerrado).toBe(true));
  });
});
