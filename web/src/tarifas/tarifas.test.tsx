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
  it('el administrador la ve en el menú, con la vigente y el borrador en una línea', async () => {
    montar();
    const menu = await screen.findByRole('navigation', { name: 'Menú principal' });
    expect(within(menu).getByRole('link', { name: 'Tarifas' })).toBeInTheDocument();
    expect(await screen.findByText(/Versión vigente: v1 \(desde 20-11-2026\) · Borrador con 3 cambios/)).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((p) => p.textContent)).toEqual([
      'Zonas',
      'Precios por ruta',
      'Reglas',
      'Recargos',
      'Peajes',
      'Cobro del conductor',
      'Pasajero',
    ]);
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

  it('la dirección antigua de precios fijos lleva a «Precios por ruta»', async () => {
    const { router } = montar('/tarifas?pestana=precios');
    expect(await screen.findByRole('table', { name: 'Precios por ruta' })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe('?pestana=rutas'));
  });

  it('cada pestaña tiene su ayuda con un ejemplo y se cierra al cambiar de sección', async () => {
    montar('/tarifas?pestana=zonas');
    await userEvent.click(await screen.findByRole('button', { name: 'Ayuda de Zonas' }));
    expect(screen.getByRole('note')).toHaveTextContent(/Ejemplo: «Oriente»/);
    await userEvent.click(screen.getByRole('tab', { name: 'Precios por ruta' }));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('sin tarifa publicada muestra la guía y la tarifa típica de aeropuerto', async () => {
    const { tarifas } = montar();
    tarifas.resumen = { ...tarifas.resumen, vigente: null };
    const guia = await screen.findByRole('region', { name: 'Primeros pasos' });
    expect(within(guia).getAllByRole('listitem')).toHaveLength(4);
    await userEvent.click(within(guia).getByRole('button', { name: 'Partir con una tarifa típica de aeropuerto' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/plantilla/')).toHaveLength(1));
  });

  it('un aviso se marca como intencional', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByText('1 aviso · Ver'));
    await userEvent.click(screen.getByRole('button', { name: 'Es intencional' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/avisos/aceptar/')).toEqual([{ clave: 'aviso-ejecutiva' }]));
    expect(await screen.findByText('1 aviso marcado como intencional en esta versión.')).toBeInTheDocument();
  });

  it('pide confirmar antes de salir con un cambio sin guardar', async () => {
    const { router } = montar('/tarifas?pestana=cobro');
    await userEvent.type(await screen.findByLabelText('Nuevo motivo'), 'Desvío');
    await userEvent.click(screen.getByRole('link', { name: 'Reservas' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Hay cambios sin guardar' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Seguir editando' }));
    expect(router.state.location.pathname).toBe('/tarifas');
  });
});

describe('precios por ruta', () => {
  it('muestra el precio en solo lectura y lo edita desde el modal Editar', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    const tabla = await screen.findByRole('table', { name: 'Precios por ruta' });
    expect(within(tabla).getByText('$20.000')).toBeInTheDocument();
    expect(within(tabla).queryByRole('textbox', { name: /Precio de/ })).not.toBeInTheDocument();
    await userEvent.click(within(tabla).getByRole('button', { name: 'Editar el precio de Aeropuerto a Providencia' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar precio por ruta' });
    const precio = within(dialogo).getByLabelText('Precio');
    expect(precio).toHaveValue('$20.000');
    await userEvent.clear(precio);
    await userEvent.type(precio, '21500');
    expect(precio).toHaveValue('$21.500');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Aplicar cambios' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/precios-fijos/{id}/')[0]).toMatchObject({ precio: 21500 }));
    expect(await within(tabla).findByText('$21.500')).toBeInTheDocument();
  });

  it('agrega una ruta buscando la comuna o la zona', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    await userEvent.click(await screen.findByRole('button', { name: /Agregar precio/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Agregar precio por ruta' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar' }));
    expect(within(dialogo).getByText('Elige el origen.')).toBeInTheDocument();
    await userEvent.type(within(dialogo).getByRole('combobox', { name: 'Desde' }), 'Aero');
    await userEvent.click(within(dialogo).getByRole('option', { name: /^Aeropuerto/ }));
    await userEvent.type(within(dialogo).getByRole('combobox', { name: 'Hasta' }), 'las');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await userEvent.type(within(dialogo).getByLabelText('Precio'), '25000');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar' }));
    await waitFor(() =>
      expect(tarifas.recibidos('POST /api/tarifas/precios-fijos/')).toEqual([
        { origen_zona: 1, origen_comuna: null, destino_comuna: '13114', destino_zona: null, precio: 25000, ambos_sentidos: true, categoria: null },
      ]),
    );
    expect(await within(screen.getByRole('table', { name: 'Precios por ruta' })).findByText('Las Condes')).toBeInTheDocument();
  });

  it('edita una ruta desde su fila', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    await userEvent.click(await screen.findByRole('button', { name: 'Editar el precio de Aeropuerto a Providencia' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar precio por ruta' });
    expect(within(dialogo).getByRole('combobox', { name: 'Desde' })).toHaveValue('Aeropuerto');
    await userEvent.click(within(dialogo).getByRole('checkbox', { name: /sentido contrario/ }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Aplicar cambios' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/precios-fijos/{id}/')[0]).toMatchObject({ ambos_sentidos: false, precio: 20000 }));
  });

  it('«Ajustar todos» está en el menú de Excel y ajustes, con el ejemplo', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    await userEvent.click(await screen.findByRole('button', { name: /Excel y ajustes/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Ajustar todos…' }));
    const dialogo = screen.getByRole('dialog', { name: 'Ajustar todos los precios' });
    expect(within(dialogo).getByText('$21.000')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Aplicar al borrador' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/precios-fijos/{id}/')).toEqual([{ precio: 21000 }]));
  });

  it('quitar pide confirmación y dice dónde se usa', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    await userEvent.click(await screen.findByRole('button', { name: 'Más acciones de Aeropuerto a Providencia' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Quitar…' }));
    const dialogo = screen.getByRole('dialog', { name: 'Quitar precio por ruta' });
    expect(within(dialogo).getByText(/pasarán a calcularse con las reglas/)).toBeInTheDocument();
    expect(tarifas.recibidos('DELETE /api/tarifas/precios-fijos/{id}/')).toEqual([]);
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Quitar' }));
    expect(await screen.findByText(/Aún no hay precios por ruta/)).toBeInTheDocument();
  });

  it('apagar los precios por ruta se guarda solo', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    await userEvent.click(await screen.findByRole('switch', { name: /Usar precios por ruta/ }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/borrador/')).toEqual([{ usar_precios_fijos: false }]));
  });

  it('resume las comunas sin precio y agrega sus rutas', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    tarifas.revision = {
      ...tarifas.revision,
      avisos: [{ donde: 'Precios por ruta', mensaje: 'Comunas con reservas en los últimos 60 días sin precio por ruta: Las Condes (4).', clave: 'sin-precio', aceptado: false, comunas: ['13114'] }],
    };
    await userEvent.click(await screen.findByText('1 comuna sin precio · Ver'));
    await userEvent.click(screen.getByRole('button', { name: 'Agregar estas rutas' }));
    const dialogo = screen.getByRole('dialog', { name: 'Agregar rutas a comunas sin precio' });
    await userEvent.type(within(dialogo).getByRole('combobox', { name: 'Desde' }), 'Aero');
    await userEvent.click(within(dialogo).getByRole('option', { name: /^Aeropuerto/ }));
    await userEvent.type(within(dialogo).getByLabelText('Hasta Las Condes'), '25000');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar 1 ruta' }));
    await waitFor(() =>
      expect(tarifas.recibidos('POST /api/tarifas/precios-fijos/')).toEqual([
        { origen_zona: 1, origen_comuna: null, destino_comuna: '13114', destino_zona: null, precio: 25000, ambos_sentidos: true },
      ]),
    );
  });
});

describe('reglas', () => {
  it('lista en orden, con la general al final, y mueve con «Después» y su aviso', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    const lista = await screen.findByRole('list', { name: 'Reglas' });
    const tarjetas = within(lista).getAllByRole('listitem');
    expect(within(tarjetas[0]).getByRole('heading', { name: /Nocturna, se revisa en el lugar 1/ })).toBeInTheDocument();
    expect(within(tarjetas[0]).getByText('Horario entre 22:00 y 06:00')).toBeInTheDocument();
    expect(within(tarjetas[0]).queryByRole('button', { name: /↑ Antes/ })).not.toBeInTheDocument();
    expect(screen.getByText('Se revisan de arriba abajo; pon arriba lo más específico. Gana la primera que aplica.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Regla general' })).getByText('Se usa cuando ninguna otra aplica')).toBeInTheDocument();
    const despues = within(tarjetas[0]).getByRole('button', { name: /↓ Después/ });
    expect(despues).toHaveAccessibleDescription('Se revisará después que «Ejecutiva»');
    despues.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/reglas/reordenar/')).toEqual([{ ids: [REGLA_EJECUTIVA.id, REGLA_NOCTURNA.id] }]));
    expect(await screen.findByText('«Nocturna» ahora se revisa después que «Ejecutiva».', { selector: 'p:not(.solo-lector)' })).toBeInTheDocument();
  });

  it('duplica y desactiva desde el menú; la inactiva no cuenta', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    await userEvent.click(await screen.findByRole('button', { name: 'Más acciones de «Nocturna»' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Duplicar' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/reglas/')[0]).toMatchObject({ nombre: 'Copia de Nocturna', activa: false, formula: 'KM_TIEMPO' }));
    await userEvent.click(screen.getByRole('button', { name: 'Más acciones de «Ejecutiva»' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Desactivar' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/reglas/{id}/')).toEqual([{ activa: false }]));
    expect(await screen.findAllByText('Inactiva: no cuenta')).not.toHaveLength(0);
  });

  it('el simulador compara hoy con el borrador en una línea', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    await userEvent.click(await screen.findByRole('button', { name: 'Aeropuerto → Providencia' }));
    expect(await screen.findByText(/\$23\.000 · Precio por ruta/)).toBeInTheDocument();
    expect(screen.getByText('Hoy cobra $23.000 → borrador $23.000 (sin cambio)')).toBeInTheDocument();
    expect(screen.getByText('Formulario llenado con: Aeropuerto → Providencia')).toBeInTheDocument();
    const pedidos = tarifas.recibidos('POST /api/tarifas/simular/') as { version: string }[];
    expect(pedidos.map((x) => x.version).sort()).toEqual(['borrador', 'vigente']);
    expect(pedidos[0]).toMatchObject({ origen: { zona: 'Aeropuerto' }, destino: { comuna: '13123' } });
  });

  it('«Probar este viaje» llena el simulador con un viaje que cumple la regla', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    await userEvent.click(await screen.findByRole('button', { name: 'Más acciones de «Nocturna»' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Probar este viaje' }));
    expect(await screen.findByText('Formulario llenado con: Viaje que cumple «Nocturna»')).toBeInTheDocument();
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/simular/')[0]).toMatchObject({ km: '15', minutos: 24 }));
    expect((tarifas.recibidos('POST /api/tarifas/simular/')[0] as { fecha_hora: string }).fecha_hora).toMatch(/T01:00:00/);
  });

  it('el calendario quita un feriado con confirmación', async () => {
    const { tarifas } = montar('/tarifas?pestana=reglas');
    await userEvent.type(await screen.findByLabelText('Fecha'), '2026-12-24');
    await userEvent.type(screen.getByLabelText('Motivo'), 'Aniversario');
    await userEvent.click(screen.getByRole('button', { name: 'Agregar feriado' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Quitar el feriado Aniversario' }));
    const dialogo = screen.getByRole('dialog', { name: 'Quitar del borrador' });
    expect(within(dialogo).getByText(/condición «feriado»/)).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Quitar' }));
    await waitFor(() => expect(tarifas.recibidos('DELETE /api/tarifas/feriados/{id}/')).toHaveLength(1));
  });
});

describe('editar regla', () => {
  it('cambia el monto, muestra «Así queda» con el ejemplo del motor y vuelve a la lista al guardar', async () => {
    const { tarifas, router } = montar(`/tarifas/reglas/${REGLA_EJECUTIVA.id}`);
    expect(await screen.findByRole('heading', { name: 'Editar «Ejecutiva»' })).toBeInTheDocument();
    const precio = screen.getByLabelText('Precio');
    await userEvent.clear(precio);
    await userEvent.type(precio, '26000');
    const asiQueda = screen.getByRole('complementary', { name: 'Así queda' });
    expect(within(asiQueda).getByText(/Zona de origen es Aeropuerto/)).toBeInTheDocument();
    expect(await within(asiQueda).findByText(/cuesta/)).toHaveTextContent('Ejemplo: un viaje de 15 km y 25 minutos cuesta $26.000 antes de recargos.');
    expect(screen.getByLabelText('Mínimo')).toHaveAttribute('placeholder', 'Sin mínimo');
    expect(screen.getByLabelText('Redondear hacia arriba a')).toHaveAttribute('placeholder', 'Usa el general');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(router.state.location.search).toBe('?pestana=reglas'));
    expect(tarifas.recibidos('PATCH /api/tarifas/reglas/{id}/')[0]).toMatchObject({ formula: 'FIJO', parametros: { precio: 26000 } });
  });

  it('muestra los errores del backend junto al campo', async () => {
    const { tarifas } = montar('/tarifas/reglas/nueva');
    tarifas.siguiente('POST /api/tarifas/reglas/', { estado: 400, cuerpo: { parametros: ['Falta «banderazo».'] } });
    await userEvent.type(await screen.findByLabelText('Nombre interno'), 'Fin de semana');
    await userEvent.click(screen.getByRole('button', { name: /Agregar condición/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Falta «banderazo».')).toBeInTheDocument();
    expect(tarifas.recibidos('POST /api/tarifas/reglas/')[0]).toMatchObject({ nombre: 'Fin de semana', condiciones: [{ dato: 'origen_zona', operador: 'es', valor: '' }] });
  });

  it('parte de una plantilla y elige los días con botones', async () => {
    const { tarifas } = montar('/tarifas/reglas/nueva');
    await userEvent.click(await screen.findByRole('button', { name: /Fin de semana/ }));
    expect(screen.getByLabelText('Nombre interno')).toHaveValue('Fin de semana');
    expect(screen.getByRole('button', { name: 'Sábado' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Viernes' }));
    expect(screen.getByRole('button', { name: 'Viernes' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(tarifas.recibidos('POST /api/tarifas/reglas/')[0]).toMatchObject({
        nombre: 'Fin de semana',
        formula: 'HEREDADA',
        parametros: { porcentaje: 10 },
        condiciones: [{ dato: 'dia_semana', operador: 'en', valor: [4, 5, 6] }],
      }),
    );
  });
});

describe('recargos, zonas, peajes, cobro y pasajero', () => {
  it('agrega un recargo por unidad y lo desactiva con el interruptor', async () => {
    const { tarifas } = montar('/tarifas?pestana=recargos');
    expect(await screen.findByText('20 %, tope $5.000')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Agregar recargo/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Nuevo recargo' });
    await userEvent.type(within(dialogo).getByLabelText('Nombre'), 'Maleta extra');
    await userEvent.selectOptions(within(dialogo).getByLabelText('Tipo'), 'POR_UNIDAD');
    await userEvent.type(within(dialogo).getByLabelText('Valor'), '1000');
    expect(within(dialogo).getByLabelText('Valor')).toHaveValue('$1.000');
    await userEvent.selectOptions(within(dialogo).getByLabelText('Lo aplica'), 'CONDUCTOR');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar recargo' }));
    await waitFor(() =>
      expect(tarifas.recibidos('POST /api/tarifas/recargos/')[0]).toMatchObject({ nombre: 'Maleta extra', tipo: 'POR_UNIDAD', valor: 1000, unidad: 'MALETAS', aplica: 'CONDUCTOR', condiciones: [] }),
    );
    const interruptor = screen.getAllByRole('switch')[0];
    await userEvent.click(interruptor);
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/recargos/{id}/')).toEqual([{ activo: false }]));
  });

  it('crea una zona por comunas y avisa si una comuna queda en dos', async () => {
    const { tarifas } = montar('/tarifas?pestana=zonas');
    expect(await screen.findByText('Se usa en 1 precio por ruta y 1 regla.')).toBeInTheDocument();
    for (const nombre of ['Oriente', 'Ejecutiva']) {
      await userEvent.click(screen.getByRole('button', { name: /Zona por comunas/ }));
      const dialogo = screen.getByRole('dialog', { name: 'Zona por comunas' });
      await userEvent.type(within(dialogo).getByLabelText(/^Nombre/), nombre);
      await userEvent.click(within(dialogo).getByRole('checkbox', { name: 'Las Condes' }));
      await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar zona' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }
    expect(tarifas.recibidos('POST /api/tarifas/zonas/')[0]).toEqual({ nombre: 'Oriente', tipo: 'COMUNAS', comunas: ['13114'], geocerca: null });
    expect(await screen.findByText('Una comuna está en dos zonas')).toBeInTheDocument();
    expect(screen.getByText('Las Condes: «Oriente» y «Ejecutiva»')).toBeInTheDocument();
  });

  it('cambia el modo de peajes a costo real, con el ejemplo en pesos, y guarda el tope al salir', async () => {
    const { tarifas } = montar('/tarifas?pestana=peajes');
    await userEvent.click(await screen.findByRole('radio', { name: /Costo real/ }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-peajes/')[0]).toMatchObject({ modo: 'COSTO_REAL' }));
    expect(await screen.findByText(/el conductor paga \$3\.200 en peajes/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Sin aprobación hasta'), '8000');
    await userEvent.tab();
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-peajes/').at(-1)).toEqual({ tope_sin_aprobacion: 8000 }));
  });

  it('el cobro del conductor se guarda solo al elegir y al salir del campo', async () => {
    const { tarifas } = montar('/tarifas?pestana=cobro');
    await userEvent.click(await screen.findByRole('radio', { name: /Al terminar, con el recorrido real/ }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-cobro/')[0]).toEqual({ fuente_km: 'GPS' }));
    await userEvent.click(screen.getByRole('radio', { name: '$500' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-cobro/').at(-1)).toEqual({ redondeo: 500 }));
    await userEvent.type(screen.getByLabelText('Nuevo motivo'), 'Desvío pedido');
    await userEvent.click(screen.getByRole('button', { name: /Agregar motivo/ }));
    await waitFor(() =>
      expect(tarifas.recibidos('PATCH /api/tarifas/politica-cobro/').at(-1)).toEqual({ motivos_ajuste: ['Peaje distinto al estimado', 'Tiempo de espera', 'Desvío pedido'] }),
    );
    const minutos = screen.getByLabelText('Si el despacho no responde en');
    await userEvent.clear(minutos);
    await userEvent.type(minutos, '10');
    await userEvent.tab();
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-cobro/').at(-1)).toEqual({ espera_aprobacion_min: 10 }));
    expect(screen.queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
  });

  it('la pestaña Pasajero enciende el interruptor y muestra la vista previa', async () => {
    const { tarifas } = montar('/tarifas?pestana=pasajero');
    expect(await screen.findByText(/el pasajero no ve montos/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: /Mostrar al pasajero/ }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/politica-cobro/')).toEqual([{ mostrar_precio_pasajero: true }]));
    expect(await screen.findByText('Total a pagar')).toBeInTheDocument();
  });
});

describe('revisar y publicar', () => {
  it('muestra los cambios y publica ahora', async () => {
    const { tarifas } = montar();
    await userEvent.click(await screen.findByRole('button', { name: 'Revisar y publicar' }));
    const dialogo = screen.getByRole('dialog', { name: 'Revisar y publicar' });
    expect(await within(dialogo).findByText('Precios por ruta: 1 nuevo, 2 cambiados')).toBeInTheDocument();
    expect(within(dialogo).getByText(/Los viajes ya confirmados no cambian/)).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Publicar ahora' }));
    expect(await within(dialogo).findByText('La versión 2 ya está vigente.')).toBeInTheDocument();
    expect(tarifas.recibidos('POST /api/tarifas/publicar/')).toEqual([{ vigente_desde: null, nota: '' }]);
  });

  it('sin borrador no consulta validar', async () => {
    const { servidor, tarifas } = montar();
    tarifas.resumen = { ...tarifas.resumen, borrador: null };
    expect(await screen.findByText(/Versión vigente: v1 \(desde/)).toBeInTheDocument();
    expect(servidor.urls.some((u) => u.includes('/api/tarifas/validar/'))).toBe(false);
  });

  it('con errores no deja publicar aunque tenga permiso', async () => {
    const { tarifas } = montar();
    tarifas.revision = { ...tarifas.revision, errores: [{ donde: 'Reglas', mensaje: 'Falta la regla general.', clave: 'error-general', aceptado: false }], puede_publicar: true };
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
