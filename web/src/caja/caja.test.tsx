/** HU-31: cierre de caja en el panel (CP-36). */

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarPanel } from '../pruebas/montar';
import { ServidorCajaFalso, SIN_TARIFA, TURNO_48 } from '../pruebas/servidorCajaFalso';
import type { TurnoPorCerrar } from './api';

const ADMIN = 'admin@andes.example';

function montar(ruta = '/caja', email = ADMIN) {
  const contexto = montarPanel(ruta, { email });
  const caja = new ServidorCajaFalso(contexto.servidor);
  return { ...contexto, caja };
}

async function abrirDialogo() {
  const tabla = await screen.findByRole('table', { name: 'Turnos por cerrar' });
  await userEvent.click(within(tabla).getByRole('button', { name: 'Cerrar caja…' }));
  return screen.getByRole('dialog', { name: /Cerrar la caja del turno de Ana Conductora/ });
}

describe('permisos', () => {
  it('el administrador lo ve en el menú', async () => {
    montar('/');
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(within(menu).getByRole('link', { name: 'Cierre de caja' })).toBeInTheDocument();
  });

  it('el despachador sin el módulo no, y por URL vuelve a Inicio con un aviso, sin consultar la API', async () => {
    const { servidor } = montar('/caja', 'despacho@andes.example');
    expect(await screen.findByText(/No tienes acceso a este módulo/)).toBeInTheDocument();
    expect(servidor.urls.some((u) => u.includes('/api/turnos/'))).toBe(false);
  });
});

describe('listado', () => {
  it('muestra el turno con su efectivo registrado', async () => {
    montar();
    const tabla = await screen.findByRole('table', { name: 'Turnos por cerrar' });
    const fila = within(tabla).getByText('Ana Conductora').closest('tr')!;
    expect(within(fila).getByText('ABCD12')).toBeInTheDocument();
    expect(within(fila).getByText('$48.000')).toBeInTheDocument();
  });

  it('con un viaje en ejecución no ofrece cerrar', async () => {
    const { caja } = montar();
    caja.turnos = [{ ...caja.turnos[0], con_viaje_en_ejecucion: true }];
    expect(await screen.findByText('Tiene un viaje en ejecución')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cerrar caja…' })).not.toBeInTheDocument();
  });

  it('sin turnos pendientes lo dice', async () => {
    const { caja } = montar();
    caja.turnos = [];
    expect(await screen.findByText('No hay turnos terminados por cerrar.')).toBeInTheDocument();
  });

  it('muestra resumen de caja y filtra por texto o solo con efectivo (CC-20)', async () => {
    const { caja } = montar();
    caja.turnos = [
      ...caja.turnos,
      {
        id: 8,
        conductor_id: 22,
        conductor: 'Pedro Sin Efectivo',
        patente: 'WXYZ99',
        hora_inicio: '2026-11-24T10:00:00-03:00',
        hora_termino: '2026-11-24T14:00:00-03:00',
        motivo_termino: 'CIERRE_ADMINISTRATIVO',
        tarifa: SIN_TARIFA,
        viajes_finalizados: 0,
        efectivo_registrado: 0,
        con_viaje_en_ejecucion: false,
      },
    ];

    const resumen = await screen.findByLabelText('Resumen de caja');
    expect(within(resumen).getByText('2')).toBeInTheDocument();
    expect(within(resumen).getByText('1')).toBeInTheDocument();
    expect(within(resumen).getByText('$48.000')).toBeInTheDocument();
    expect(screen.getByText('Cierre administrativo')).toBeInTheDocument();

    const usuario = userEvent.setup();
    await usuario.click(screen.getByRole('button', { name: /Solo con efectivo \(1\)/ }));
    const tabla = screen.getByRole('table', { name: 'Turnos por cerrar' });
    expect(within(tabla).getByText('Ana Conductora')).toBeInTheDocument();
    expect(within(tabla).queryByText('Pedro Sin Efectivo')).not.toBeInTheDocument();

    await usuario.type(screen.getByLabelText('Buscar turno'), 'inexistente');
    expect(screen.getByText('Ningún turno coincide con el filtro actual.')).toBeInTheDocument();
    await usuario.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(within(screen.getByRole('table', { name: 'Turnos por cerrar' })).getByText('Pedro Sin Efectivo')).toBeInTheDocument();
  });
});

describe('cierre (CP-36)', () => {
  it('rinde 48.000: cuadra y se cierra sin observación', async () => {
    const { caja } = montar();
    const dialogo = await abrirDialogo();
    await userEvent.type(within(dialogo).getByLabelText('Efectivo rendido (CLP)'), '48000');
    expect(within(dialogo).getByText('Cuadra con lo que debe rendir.')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cerrar caja' }));
    expect(await screen.findByText(/Caja cerrada para Ana Conductora: cuadra con lo registrado/)).toBeInTheDocument();
    expect(caja.cierres).toEqual([{ id: 7, cuerpo: { monto_rendido: 48000 } }]);
    expect(await screen.findByText('No hay turnos terminados por cerrar.')).toBeInTheDocument();
  });

  it('rinde 45.000: pide la observación antes de enviar', async () => {
    const { caja } = montar();
    const dialogo = await abrirDialogo();
    await userEvent.type(within(dialogo).getByLabelText('Efectivo rendido (CLP)'), '45000');
    expect(within(dialogo).getByText('Faltan $3.000.')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cerrar caja' }));
    expect(within(dialogo).getByText('Explica la diferencia entre lo rendido y lo que debía rendir.')).toBeInTheDocument();
    expect(caja.cierres).toEqual([]);
    await userEvent.type(within(dialogo).getByLabelText('Observación'), 'Vuelto mal dado');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cerrar caja' }));
    expect(await screen.findByText(/faltaron \$3\.000/)).toBeInTheDocument();
    expect(caja.cierres[0].cuerpo).toEqual({ monto_rendido: 45000, observacion: 'Vuelto mal dado' });
  });

  it('rinde 0: falta todo', async () => {
    montar();
    const dialogo = await abrirDialogo();
    await userEvent.type(within(dialogo).getByLabelText('Efectivo rendido (CLP)'), '0');
    expect(within(dialogo).getByText('Faltan $48.000.')).toBeInTheDocument();
  });

  it('monto inválido', async () => {
    const { caja } = montar();
    const dialogo = await abrirDialogo();
    await userEvent.type(within(dialogo).getByLabelText('Efectivo rendido (CLP)'), '-5');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cerrar caja' }));
    expect(within(dialogo).getByText('Ingresa el efectivo rendido, en pesos enteros.')).toBeInTheDocument();
    expect(caja.cierres).toEqual([]);
  });

  it('segundo cierre: muestra el 409 del servidor', async () => {
    const { caja } = montar();
    caja.siguiente({ estado: 409, cuerpo: { detail: 'Este turno ya tiene su cierre de caja.', code: 'cierre_repetido' } });
    const dialogo = await abrirDialogo();
    await userEvent.type(within(dialogo).getByLabelText('Efectivo rendido (CLP)'), '48000');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cerrar caja' }));
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent('Este turno ya tiene su cierre de caja.');
  });

  it('ofrece igualar monto registrado para cuadrar rápido en el diálogo (CC-20)', async () => {
    montar();
    const dialogo = await abrirDialogo();
    await userEvent.click(within(dialogo).getByRole('button', { name: /Igualar lo que debe rendir/ }));
    expect(within(dialogo).getByLabelText('Efectivo rendido (CLP)')).toHaveValue('48000');
    expect(within(dialogo).getByText('Cuadra con lo que debe rendir.')).toBeInTheDocument();
  });
});

describe('contra la tarifa (HU-87)', () => {
  const TARIFA: TurnoPorCerrar['tarifa'] = {
    ...SIN_TARIFA,
    con_tarifa: 3,
    segun_tarifa: 33000,
    peajes_pasajero: 3000,
    debia_cobrar: 36000,
    debia_efectivo: 26000,
    cobrado_con_tarifa: 36000,
    ajustes: 2000,
    diferencia_tarifa: 0,
    sin_motivo: -2000,
    reembolso_peajes: 3000,
    reembolso: 'DESCUENTO_EN_CAJA',
    ajustes_detalle: [{ viaje: 40, linea: 9, concepto: 'Tiempo de espera', monto: 2000, aplicado_por: 'CONDUCTOR', tiene_comprobante: true }],
  };

  it('muestra las métricas, lo que debía cobrarse y la diferencia sin motivo', async () => {
    const { caja } = montar();
    caja.turnos = [{ ...TURNO_48, tarifa: TARIFA }];
    const tabla = await screen.findByRole('table', { name: 'Turnos por cerrar' });
    expect(within(tabla).getByText('$36.000')).toBeInTheDocument();
    expect(within(tabla).getByText('Sin motivo −$2.000')).toBeInTheDocument();
    const metricas = screen.getByLabelText('Resumen de caja');
    expect(within(metricas).getByText('Debía cobrar en efectivo')).toBeInTheDocument();
    expect(within(metricas).getByText('+$2.000')).toBeInTheDocument();
  });

  it('el diálogo descuenta el reembolso de peajes de lo que debe rendir', async () => {
    const { caja } = montar();
    caja.turnos = [{ ...TURNO_48, tarifa: TARIFA }];
    const dialogo = await abrirDialogo();
    expect(within(dialogo).getByText('Debía cobrar')).toBeInTheDocument();
    expect(within(dialogo).getByText('−$3.000 (se descuenta)')).toBeInTheDocument();
    const ajustes = within(dialogo).getByRole('list', { name: 'Ajustes del conductor' });
    expect(within(ajustes).getByRole('link', { name: 'Viaje #40' })).toHaveAttribute('href', '/reservas/40');
    expect(within(ajustes).getByText(/Tiempo de espera · \+\$2\.000/)).toBeInTheDocument();
    expect(within(dialogo).getByRole('button', { name: 'Ver la foto del comprobante del viaje #40' })).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: /Igualar lo que debe rendir \(\$45\.000\)/ }));
    expect(within(dialogo).getByText('Cuadra con lo que debe rendir.')).toBeInTheDocument();
  });

  it('con ajustes por aprobar no ofrece cerrar y lleva a la bandeja', async () => {
    const { caja } = montar();
    caja.turnos = [{ ...TURNO_48, tarifa: { ...TARIFA, ajustes_pendientes: 1 } }];
    const tabla = await screen.findByRole('table', { name: 'Turnos por cerrar' });
    expect(within(tabla).getByRole('link', { name: /1 ajuste por aprobar/ })).toHaveAttribute('href', '/reservas/ajustes');
    expect(within(tabla).queryByRole('button', { name: 'Cerrar caja…' })).not.toBeInTheDocument();
  });

  it('con viajes sin km tampoco', async () => {
    const { caja } = montar();
    caja.turnos = [{ ...TURNO_48, tarifa: { ...TARIFA, sin_motivo: 0, viajes_sin_km: 2 } }];
    const tabla = await screen.findByRole('table', { name: 'Turnos por cerrar' });
    expect(within(tabla).getByRole('link', { name: /2 viajes sin km/ })).toBeInTheDocument();
    expect(within(tabla).getByText('Ajuste con motivo +$2.000')).toBeInTheDocument();
  });
});
