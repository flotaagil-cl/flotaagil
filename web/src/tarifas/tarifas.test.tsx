/** CC-28 (HU-84, CP-81): pantallas de Tarifas en el panel. */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { montarPanel } from '../pruebas/montar';
import { ServidorAuthFalso } from '../pruebas/servidorAuthFalso';
import { REGLA_EJECUTIVA, REGLA_NOCTURNA, ServidorTarifasFalso } from '../pruebas/servidorTarifasFalso';
import { ajustar, cobraEnTexto, condicionEnTexto, ejemploDeRegla, estadoRegla, leerMonto, normalizarTexto, valorRecargo } from './textos';

const ADMIN = 'admin@andes.example';

function montar(ruta = '/tarifas', email = ADMIN) {
  const contexto = montarPanel(ruta, { email });
  const tarifas = new ServidorTarifasFalso(contexto.servidor);
  return { ...contexto, tarifas };
}

describe('textos', () => {
  it('describe condiciones, fórmulas y recargos en castellano', () => {
    expect(condicionEnTexto({ dato: 'horario', operador: 'entre', valor: ['22:00', '06:00'] })).toBe('Horario entre 22:00 y 06:00');
    expect(condicionEnTexto({ dato: 'origen_comuna', operador: 'en', valor: ['13123', '13101'] }, { comunas: new Map([['13123', 'Providencia'], ['13101', 'Santiago']]) })).toBe(
      'Comuna de origen está en Providencia o Santiago',
    );
    expect(condicionEnTexto({ dato: 'feriado', operador: 'es', valor: true })).toBe('Feriado');
    expect(condicionEnTexto({ dato: 'origen_comuna', operador: 'es', valor: '' })).toBe('Comuna de origen es …');
    expect(normalizarTexto('Ñuñoa Alhué')).toBe('nunoa alhue');
    expect(cobraEnTexto(REGLA_NOCTURNA)).toBe('$2.000 + $800 por km + $150 por minuto (mínimo $7.000)');
    expect(valorRecargo({ tipo: 'POR_UNIDAD', valor: 1000, unidad: 'MALETAS', cantidad_incluida: 2, tope: null })).toBe('$1.000 por maleta (incluye 2)');
  });

  it('calcula el ejemplo de una regla y el ajuste masivo con redondeo hacia arriba', () => {
    // 2.000 + 10 km × 800 + 20 min × 150 = 13.000
    expect(ejemploDeRegla(REGLA_NOCTURNA)).toBe(13000);
    expect(ejemploDeRegla({ formula: 'TRAMOS', parametros: { banderazo: 1000, tramos: [{ desde_km: 0, hasta_km: 5, por_km: 1000 }, { desde_km: 5, hasta_km: null, por_km: 500 }] }, minimo: null, maximo: null, redondeo: 1000 })).toBe(9000);
    expect(ajustar(20000, 5, true, 500)).toBe(21000);
    expect(ajustar(20000, 3, false, 0)).toBe(19400);
    expect(leerMonto('$20.000')).toBe(20000);
    expect(leerMonto('20,5')).toBeNull();
    expect(estadoRegla({ activa: true, vigente_desde: '2099-01-01', vigente_hasta: null }).tono).toBe('revision');
    expect(estadoRegla({ activa: true, vigente_desde: '2026-01-01', vigente_hasta: '2026-03-31' }, '2026-04-01').texto).toBe('Vencida');
    expect(estadoRegla({ activa: true, vigente_desde: null, vigente_hasta: '2026-03-31' }, '2026-03-31').texto).toBe('Activa hasta el 31-03-2026');
    expect(estadoRegla({ activa: false, vigente_desde: null, vigente_hasta: null }).texto).toBe('Desactivada');
  });
});

describe('permisos y encabezado', () => {
  it('el administrador la ve en el menú, con la vigente y los cambios del borrador', async () => {
    montar();
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(within(menu).getByRole('link', { name: 'Tarifas' })).toBeInTheDocument();
    expect(await screen.findByText(/Vigente: versión 1, desde 20-11-2026/)).toBeInTheDocument();
    expect(screen.getByText('Borrador · 3 cambios sin publicar')).toBeInTheDocument();
  });

  it('el despachador sin el módulo no entra ni consulta la API', async () => {
    const { servidor } = montar('/tarifas', 'despacho@andes.example');
    expect(await screen.findByText(/No tienes acceso a este módulo/)).toBeInTheDocument();
    expect(servidor.urls.some((u) => u.includes('/api/tarifas/'))).toBe(false);
  });

  it('el despachador con el módulo edita, pero publicar queda para el administrador', async () => {
    const servidor = new ServidorAuthFalso();
    servidor.modulos.set(2, ['RESERVAS', 'TARIFAS']);
    const contexto = montarPanel('/tarifas', { email: 'despacho@andes.example', servidor });
    const tarifas = new ServidorTarifasFalso(contexto.servidor);
    tarifas.resumen = { ...tarifas.resumen, puede_publicar: false };
    expect(await screen.findByText('Puedes editar el borrador; publicarlo lo hace el administrador.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revisar y publicar' })).toBeDisabled();
  });
});

describe('precios fijos', () => {
  it('edita un precio en la tabla y lo guarda al salir del campo', async () => {
    const { tarifas } = montar();
    const precio = await screen.findByRole('textbox', { name: 'Precio de Aeropuerto a Providencia' });
    await userEvent.clear(precio);
    await userEvent.type(precio, '21.500{Enter}');
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/precios-fijos/{id}/')).toEqual([{ precio: 21500 }]));
  });

  it('agrega un precio con su validación', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('button', { name: /Agregar precio/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Agregar precio fijo' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar' }));
    expect(within(dialogo).getByText('Elige el origen.')).toBeInTheDocument();
    await userEvent.selectOptions(within(dialogo).getByLabelText('Desde'), 'Aeropuerto');
    await userEvent.selectOptions(within(dialogo).getByLabelText('Hasta'), 'Las Condes');
    await userEvent.type(within(dialogo).getByLabelText('Precio'), '22000');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar' }));
    await waitFor(() =>
      expect(tarifas.recibidos('POST /api/tarifas/precios-fijos/')).toEqual([
        { origen_zona: 1, origen_comuna: null, destino_comuna: '13114', destino_zona: null, precio: 22000, ambos_sentidos: true, categoria: null },
      ]),
    );
    expect(await screen.findByText('Las Condes')).toBeInTheDocument();
  });

  it('«Ajustar todos» muestra el ejemplo y aplica al borrador', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Ajustar todos' }));
    const dialogo = screen.getByRole('dialog', { name: 'Ajustar todos los precios' });
    expect(within(dialogo).getByText('$21.000')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Aplicar al borrador' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/precios-fijos/{id}/')).toEqual([{ precio: 21000 }]));
  });

  it('quitar pide confirmación', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Quitar el precio de Aeropuerto a Providencia' }));
    const dialogo = screen.getByRole('dialog', { name: 'Quitar precio fijo' });
    expect(tarifas.recibidos('DELETE /api/tarifas/precios-fijos/{id}/')).toEqual([]);
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Quitar' }));
    expect(await screen.findByText(/Aún no hay precios fijos/)).toBeInTheDocument();
  });

  it('apagar los precios fijos edita el borrador', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Usar precios fijos/ }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/borrador/')).toEqual([{ usar_precios_fijos: false }]));
  });
});

describe('reglas', () => {
  it('lista en orden, con la general al final, y reordena con el teclado', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    const lista = await screen.findByRole('list', { name: 'Reglas' });
    const tarjetas = within(lista).getAllByRole('listitem');
    expect(within(tarjetas[0]).getByRole('heading', { name: /1\. Nocturna/ })).toBeInTheDocument();
    expect(within(tarjetas[0]).getByText('Horario entre 22:00 y 06:00')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Regla general' })).getByText('Se usa cuando ninguna otra calza')).toBeInTheDocument();
    expect(await screen.findByText(/Regla «Ejecutiva»: Nunca se usa/)).toBeInTheDocument();
    const bajar = within(tarjetas[0]).getByRole('button', { name: 'Bajar Nocturna' });
    bajar.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/reglas/reordenar/')).toEqual([{ ids: [REGLA_EJECUTIVA.id, REGLA_NOCTURNA.id] }]));
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Reglas' })).getAllByRole('heading')[0]).toHaveTextContent('1. Ejecutiva'));
  });

  it('duplica como desactivada y desactiva', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicar Nocturna' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/reglas/')[0]).toMatchObject({ nombre: 'Copia de Nocturna', activa: false, formula: 'KM_TIEMPO' }));
    await userEvent.click(screen.getByRole('button', { name: 'Desactivar Ejecutiva' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/reglas/{id}/')).toEqual([{ activa: false }]));
  });

  it('el simulador muestra de dónde sale el precio y el desglose', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    await userEvent.click(await screen.findByRole('button', { name: 'Aeropuerto → Providencia' }));
    expect(await screen.findByText('$23.000')).toBeInTheDocument();
    expect(screen.getByText('Precio fijo', { selector: 'strong' })).toBeInTheDocument();
    expect(tarifas.recibidos('POST /api/tarifas/simular/')[0]).toMatchObject({ version: 'borrador', origen: { zona: 'Aeropuerto' }, destino: { comuna: '13123' } });
  });
});

describe('editar regla', () => {
  it('cambia la fórmula, muestra «Así queda» y vuelve a la lista al guardar', async () => {
    const { tarifas, router } = montar(`/tarifas/reglas/${REGLA_EJECUTIVA.id}`);
    expect(await screen.findByRole('heading', { name: 'Editar «Ejecutiva»' })).toBeInTheDocument();
    const precio = screen.getByLabelText('Precio');
    await userEvent.clear(precio);
    await userEvent.type(precio, '26000');
    const asiQueda = screen.getByRole('complementary', { name: 'Así queda' });
    expect(within(asiQueda).getByText(/Zona de origen es Aeropuerto/)).toBeInTheDocument();
    expect(within(asiQueda).getAllByText('$26.000').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar en el borrador' }));
    await waitFor(() => expect(router.state.location.search).toBe('?pestana=reglas'));
    expect(tarifas.recibidos('PATCH /api/tarifas/reglas/{id}/')[0]).toMatchObject({ formula: 'FIJO', parametros: { precio: 26000 } });
  });

  it('muestra los errores del backend junto al campo', async () => {
    const { tarifas } = montar('/tarifas/reglas/nueva');
    tarifas.siguiente('POST /api/tarifas/reglas/', { estado: 400, cuerpo: { parametros: ['Falta «banderazo».'] } });
    await userEvent.type(await screen.findByLabelText('Nombre interno'), 'Fin de semana');
    await userEvent.click(screen.getByRole('button', { name: /Agregar condición/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar en el borrador' }));
    expect(await screen.findByText('Falta «banderazo».')).toBeInTheDocument();
    expect(tarifas.recibidos('POST /api/tarifas/reglas/')[0]).toMatchObject({ nombre: 'Fin de semana', condiciones: [{ dato: 'origen_zona', operador: 'es', valor: '' }] });
  });
});

describe('recargos, zonas, peajes y cobro', () => {
  it('agrega un recargo por unidad', async () => {
    const { tarifas } = montar('/tarifas?pestana=recargos');
    expect(await screen.findByText('20 %, tope $5.000')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Agregar recargo/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Nuevo recargo' });
    await userEvent.type(within(dialogo).getByLabelText('Nombre'), 'Maleta extra');
    await userEvent.selectOptions(within(dialogo).getByLabelText('Tipo'), 'POR_UNIDAD');
    await userEvent.type(within(dialogo).getByLabelText('Valor'), '1000');
    await userEvent.selectOptions(within(dialogo).getByLabelText('Lo aplica'), 'CONDUCTOR');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(tarifas.recibidos('POST /api/tarifas/recargos/')[0]).toMatchObject({ nombre: 'Maleta extra', tipo: 'POR_UNIDAD', valor: 1000, unidad: 'MALETAS', aplica: 'CONDUCTOR', condiciones: [] }),
    );
  });

  it('crea una zona por comunas', async () => {
    const { tarifas } = montar('/tarifas?pestana=zonas');
    expect(await screen.findByText('Se usa en 1 precio fijo y 1 regla.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Zona por comunas/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Zona por comunas' });
    await userEvent.type(within(dialogo).getByLabelText(/^Nombre/), 'Oriente');
    await userEvent.click(within(dialogo).getByRole('checkbox', { name: 'Las Condes' }));
    await userEvent.click(within(dialogo).getByRole('checkbox', { name: 'Providencia' }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/zonas/')).toEqual([{ nombre: 'Oriente', tipo: 'COMUNAS', comunas: ['13114', '13123'], geocerca: null }]));
  });

  it('cambia el modo de peajes a costo real con su tope', async () => {
    const { tarifas } = montar('/tarifas?pestana=peajes');
    await userEvent.click(await screen.findByRole('radio', { name: /Costo real/ }));
    await userEvent.type(screen.getByLabelText('Sin aprobación hasta'), '8000');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar política' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-peajes/')[0]).toMatchObject({ modo: 'COSTO_REAL', tope_sin_aprobacion: 8000 }));
    expect(await screen.findByText('Política de peajes guardada en el borrador.')).toBeInTheDocument();
  });

  it('guarda el cobro del conductor y agrega un motivo', async () => {
    const { tarifas } = montar('/tarifas?pestana=cobro');
    await userEvent.click(await screen.findByRole('radio', { name: /Al finalizar, con el recorrido real/ }));
    await userEvent.type(screen.getByLabelText('Nuevo motivo'), 'Desvío pedido');
    await userEvent.click(screen.getByRole('button', { name: /Agregar motivo/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mostrar al pasajero lo que se le cobrará' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(tarifas.recibidos('PATCH /api/tarifas/politica-cobro/')[0]).toMatchObject({
        fuente_km: 'GPS',
        motivos_ajuste: ['Peaje distinto al estimado', 'Tiempo de espera', 'Desvío pedido'],
        despachador_puede_publicar: false,
        mostrar_precio_pasajero: true,
      }),
    );
  });
});

describe('revisar y publicar', () => {
  it('muestra los cambios y publica ahora', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar y publicar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Revisar y publicar' });
    expect(await within(dialogo).findByText('Precios fijos: 1 nuevo, 2 cambiados')).toBeInTheDocument();
    expect(within(dialogo).getByText(/Los viajes ya confirmados no cambian/)).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Publicar ahora' }));
    expect(await within(dialogo).findByText('La versión 2 ya está vigente.')).toBeInTheDocument();
    expect(tarifas.recibidos('POST /api/tarifas/publicar/')).toEqual([{ vigente_desde: null, nota: '' }]);
  });

  it('sin borrador no consulta validar', async () => {
    const { servidor, tarifas } = montar();
    tarifas.resumen = { ...tarifas.resumen, borrador: null };
    expect(await screen.findByText(/Vigente: versión 1/)).toBeInTheDocument();
    expect(servidor.urls.some((u) => u.includes('/api/tarifas/validar/'))).toBe(false);
  });

  it('con errores no deja publicar aunque tenga permiso', async () => {
    const { tarifas } = montar();
    tarifas.revision = { ...tarifas.revision, errores: [{ donde: 'Reglas', mensaje: 'Falta la regla general.' }], puede_publicar: true };
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar y publicar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Revisar y publicar' });
    expect(await within(dialogo).findByText('1 error impide publicar')).toBeInTheDocument();
    expect(within(dialogo).getByRole('button', { name: 'Publicar ahora' })).toBeDisabled();
  });

  it('programar exige la fecha', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar y publicar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Revisar y publicar' });
    await userEvent.click(await within(dialogo).findByRole('radio', { name: 'Programar' }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Programar' }));
    expect(within(dialogo).getByText('Indica la fecha y hora.')).toBeInTheDocument();
    expect(tarifas.recibidos('POST /api/tarifas/publicar/')).toEqual([]);
  });
});
