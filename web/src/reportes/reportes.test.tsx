/** HU-06: reportes operativos y exportación CSV (CP-25). */

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hoy, sumarDias } from '../hora/hora';
import { montarPanel } from '../pruebas/montar';
import { LIQUIDACION, ServidorReportesFalso } from '../pruebas/servidorReportesFalso';

const ADMIN = 'admin@andes.example';

function montar(ruta = '/reportes', email = ADMIN) {
  const contexto = montarPanel(ruta, { email });
  const reportes = new ServidorReportesFalso(contexto.servidor);
  return { ...contexto, reportes };
}

const tabla = (nombre: string) => screen.findByRole('table', { name: nombre });

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
});

describe('permisos', () => {
  it('el administrador lo ve en el menú', async () => {
    montar('/');
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(within(menu).getByRole('link', { name: 'Reportes' })).toBeInTheDocument();
  });

  it('el despachador sin el módulo no, y por URL vuelve a Inicio con un aviso, sin consultar la API', async () => {
    const { servidor } = montar('/reportes', 'despacho@andes.example');
    expect(await screen.findByText(/No tienes acceso a este módulo/)).toBeInTheDocument();
    expect(servidor.urls.some((u) => u.includes('/api/reportes/'))).toBe(false);
  });
});

describe('liquidación', () => {
  it('por defecto muestra hoy, con los cierres forzados y los totales del período', async () => {
    const { reportes } = montar();
    const contenido = await tabla('Liquidación por conductor');
    const fila = within(contenido).getByText('Ana Conductora').closest('tr')!;
    expect(within(fila).getByText('15-07-2026')).toBeInTheDocument();
    expect(within(fila).getByText('$13.000')).toBeInTheDocument();
    expect(within(contenido).getByRole('columnheader', { name: 'Cierres forzados' })).toBeInTheDocument();
    const totales = within(contenido).getByText('Total', { selector: 'tfoot *' }).closest('tr')!;
    expect(within(totales).getByText('$13.000')).toBeInTheDocument();
    expect(reportes.consultas[0]).toBe(`liquidacion?desde=${hoy()}&hasta=${hoy()}`);
  });

  it('explica qué incluye', async () => {
    montar();
    expect(await screen.findByText(/Incluye los cierres forzados/)).toBeInTheDocument();
  });
});

describe('filtros', () => {
  it('por fecha, conductor y convenio, con opciones de la API', async () => {
    const { reportes } = montar();
    await tabla('Liquidación por conductor');
    const conductor = screen.getByRole('combobox', { name: 'Conductor' });
    await within(conductor).findByRole('option', { name: 'Ana Conductora' });
    await userEvent.selectOptions(conductor, 'Ana Conductora');
    await waitFor(() => expect(reportes.consultas.at(-1)).toContain('conductor=3'));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Convenio' }), 'Minera Norte');
    await waitFor(() => expect(reportes.consultas.at(-1)).toContain('convenio=9'));
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-07-01' } });
    await waitFor(() => expect(reportes.consultas.at(-1)).toContain('desde=2026-07-01'));
  });

  it('una fecha inicial posterior a la final se explica, sin consultar', async () => {
    const { reportes } = montar('/reportes?desde=2026-07-31&hasta=2026-07-01');
    expect(await screen.findByText('La fecha inicial no puede ser posterior a la final.')).toBeInTheDocument();
    expect(reportes.consultas).toEqual([]);
    expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeDisabled();
  });

  it('los filtros quedan en la URL', async () => {
    const { reportes } = montar('/reportes?tipo=cancelaciones&desde=2026-07-01&hasta=2026-07-31');
    await tabla('Cancelaciones');
    expect(reportes.consultas[0]).toBe('cancelaciones?desde=2026-07-01&hasta=2026-07-31');
  });

  it('un tipo desconocido en la URL vuelve a la liquidación', async () => {
    montar('/reportes?tipo=otro');
    expect(await tabla('Liquidación por conductor')).toBeInTheDocument();
  });
});

describe('otros reportes', () => {
  it('cancelaciones: tasa por origen', async () => {
    montar();
    await tabla('Liquidación por conductor');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reporte' }), 'Cancelaciones');
    const contenido = await tabla('Cancelaciones');
    const fila = within(contenido).getByText('Pasajero').closest('tr')!;
    expect(within(fila).getByText('12,5 %')).toBeInTheDocument();
    expect(within(contenido).getByText('Total, de 16 reservas')).toBeInTheDocument();
  });

  it('al cambiar de reporte no muestra los datos del anterior bajo el título nuevo', async () => {
    const { reportes } = montar();
    await tabla('Liquidación por conductor');
    let soltar = () => {};
    reportes.espera = new Promise((resolver) => {
      soltar = resolver;
    });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reporte' }), 'Facturación por convenio');
    expect(await screen.findByLabelText('Cargando el reporte')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Facturación por convenio' })).not.toBeInTheDocument();
    soltar();
    expect(await screen.findByText('Sin datos en este período.')).toBeInTheDocument();
  });

  it('sin datos lo dice', async () => {
    montar('/reportes?tipo=facturacion');
    expect(await screen.findByText('Sin datos en este período.')).toBeInTheDocument();
  });

  it('muestra un valor vacío como guion', async () => {
    const { reportes } = montar();
    reportes.reportes.liquidacion = { ...LIQUIDACION, filas: [{ ...LIQUIDACION.filas[0], cierres_forzados: null }] };
    const contenido = await tabla('Liquidación por conductor');
    expect(within(contenido).getByText('—')).toBeInTheDocument();
  });

  it('pagina', async () => {
    const { reportes } = montar();
    reportes.reportes.liquidacion = { ...LIQUIDACION, next: 'x' };
    await tabla('Liquidación por conductor');
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(reportes.consultas.at(-1)).toContain('page=2'));
  });

  it('una falla ofrece reintentar', async () => {
    const { reportes } = montar();
    reportes.siguiente('/api/reportes/liquidacion/', { estado: 500, cuerpo: {} });
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await tabla('Liquidación por conductor')).toBeInTheDocument();
  });
});

describe('exportar CSV', () => {
  it('descarga con los mismos filtros', async () => {
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { reportes } = montar('/reportes?desde=2026-07-01&hasta=2026-07-31&conductor=3');
    await tabla('Liquidación por conductor');
    await userEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    await waitFor(() => expect(clic).toHaveBeenCalled());
    expect(reportes.descargas).toEqual(['liquidacion?desde=2026-07-01&hasta=2026-07-31&conductor=3']);
    expect((clic.mock.contexts[0] as HTMLAnchorElement).download).toBe('liquidacion-2026-07-01-2026-07-31.csv');
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it('una falla se informa', async () => {
    const { reportes } = montar();
    reportes.siguiente('/api/reportes/liquidacion/csv/', { estado: 500, cuerpo: {} });
    await tabla('Liquidación por conductor');
    await userEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});

describe('mejoras UX/UI (CC-20)', () => {
  it('muestra resumen KPI y atajos rápidos de rango de fechas con restablecer', async () => {
    const { reportes } = montar();
    await tabla('Liquidación por conductor');
    const resumen = screen.getByLabelText('Resumen del reporte');
    expect(within(resumen).getByText('$13.000')).toBeInTheDocument();
    expect(within(resumen).getByText('2')).toBeInTheDocument();

    const usuario = userEvent.setup();
    await usuario.click(screen.getByRole('button', { name: 'Últimos 7 días' }));
    const esperadoDesde = sumarDias(hoy(), -6);
    await waitFor(() => expect(reportes.consultas.at(-1)).toBe(`liquidacion?desde=${esperadoDesde}&hasta=${hoy()}`));
    expect(screen.getByRole('button', { name: 'Últimos 7 días' })).toHaveAttribute('aria-pressed', 'true');

    await usuario.click(screen.getByRole('button', { name: 'Restablecer' }));
    await waitFor(() => expect(reportes.consultas.at(-1)).toBe(`liquidacion?desde=${hoy()}&hasta=${hoy()}`));
  });

  it('en estado vacío de un día ofrece ampliar rango y en historial pinta EstadoEtiqueta', async () => {
    const { reportes } = montar('/reportes?tipo=facturacion');
    expect(await screen.findByText('Sin datos en este período.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver últimos 7 días' }));
    await waitFor(() => expect(reportes.consultas.at(-1)).toContain(`desde=${sumarDias(hoy(), -6)}`));

    reportes.reportes.historial = {
      columnas: [
        { clave: 'id', titulo: 'Reserva', tipo: 'entero' },
        { clave: 'estado', titulo: 'Estado', tipo: 'texto' },
        { clave: 'monto', titulo: 'Monto', tipo: 'pesos' },
      ],
      filas: [{ id: 42, estado: 'Finalizado', monto: 18000 }],
      totales: { id: 1, monto: 18000 },
      count: 1,
      next: null,
      previous: null,
    };
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reporte' }), 'Historial de viajes');
    const contenido = await tabla('Historial de viajes');
    expect(within(contenido).getByText('Finalizado').querySelector('svg')).not.toBeNull();
    expect(within(contenido).getByText('Total: 1', { selector: 'tfoot *' })).toBeInTheDocument();
  });
});

describe('traslados con detalle de cobro (HU-88)', () => {
  it('muestra las métricas contra la tarifa y la diferencia negativa', async () => {
    const { reportes } = montar('/reportes?tipo=traslados');
    const contenido = await tabla('Traslados con detalle de cobro');
    const resumen = screen.getByLabelText('Resumen del reporte');
    expect(within(resumen).getByText('Según tarifa')).toBeInTheDocument();
    expect(within(resumen).getByText('$32.000')).toBeInTheDocument();
    expect(within(resumen).getByText('Cobrado de menos sin motivo')).toBeInTheDocument();
    expect(within(resumen).getByText('$1.500')).toBeInTheDocument();
    const fila = within(contenido).getByText('Regla general').closest('tr')!;
    expect(within(fila).getByText('−$2.000')).toBeInTheDocument();
    expect(within(contenido).getByText('Total: 2', { selector: 'tfoot *' })).toBeInTheDocument();
    expect(reportes.consultas[0]).toBe(`traslados?desde=${hoy()}&hasta=${hoy()}`);
  });
});

describe('exportar Excel (HU-88)', () => {
  async function abrir() {
    await userEvent.click(screen.getByRole('button', { name: 'Exportar Excel' }));
    return screen.findByRole('dialog', { name: 'Exportar Excel' });
  }

  it('resume los filtros, ofrece las 5 hojas y descarga las elegidas', async () => {
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { reportes } = montar('/reportes?desde=2026-07-01&hasta=2026-07-31&conductor=3');
    await tabla('Liquidación por conductor');
    await within(screen.getByRole('combobox', { name: 'Conductor' })).findByRole('option', { name: 'Ana Conductora' });
    const dialogo = await abrir();
    const filtros = within(dialogo).getByLabelText('Filtros activos');
    expect(within(filtros).getByText('01-07-2026 al 31-07-2026 (31 días)')).toBeInTheDocument();
    expect(within(filtros).getByText('Ana Conductora')).toBeInTheDocument();
    const casillas = within(dialogo).getAllByRole('checkbox');
    expect(casillas).toHaveLength(5);
    expect(within(dialogo).getByRole('checkbox', { name: /Tarifas usadas/ })).not.toBeChecked();
    expect(within(dialogo).getByRole('checkbox', { name: /Traslados/ })).toBeChecked();
    await userEvent.click(within(dialogo).getByRole('checkbox', { name: /Cierres de caja/ }));
    await userEvent.click(within(dialogo).getByRole('checkbox', { name: /Tarifas usadas/ }));
    expect(within(dialogo).getByText(/puede tardar unos segundos/)).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Descargar .xlsx' }));
    await waitFor(() => expect(clic).toHaveBeenCalled());
    expect(reportes.descargas).toEqual([
      'excel?desde=2026-07-01&hasta=2026-07-31&conductor=3&hojas=traslados&hojas=detalle&hojas=resumen&hojas=tarifas',
    ]);
    expect((clic.mock.contexts[0] as HTMLAnchorElement).download).toBe('flotaagil-traslados-2026-07-01_2026-07-31.xlsx');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('más de 31 días se explica y no deja descargar', async () => {
    montar('/reportes?desde=2026-07-01&hasta=2026-08-01');
    await tabla('Liquidación por conductor');
    const dialogo = await abrir();
    expect(within(dialogo).getByRole('alert')).toHaveTextContent('El Excel abarca hasta 31 días');
    expect(within(dialogo).getByRole('button', { name: 'Descargar .xlsx' })).toBeDisabled();
  });

  it('sin hojas no deja descargar, y una falla se informa', async () => {
    const { reportes } = montar();
    reportes.siguiente('/api/reportes/excel/', { estado: 400, cuerpo: { hasta: ['El Excel abarca hasta 31 días.'] } });
    await tabla('Liquidación por conductor');
    const dialogo = await abrir();
    for (const casilla of within(dialogo).getAllByRole('checkbox', { checked: true })) await userEvent.click(casilla);
    expect(within(dialogo).getByText('Elige al menos una hoja.')).toBeInTheDocument();
    expect(within(dialogo).getByRole('button', { name: 'Descargar .xlsx' })).toBeDisabled();
    await userEvent.click(within(dialogo).getByRole('checkbox', { name: /Resumen/ }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Descargar .xlsx' }));
    expect(await within(dialogo).findByRole('alert')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
