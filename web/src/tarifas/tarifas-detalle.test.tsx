/** CC-28 (HU-84, CP-81): peajes estimados, condiciones, historial, importar, feriados y errores. */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorApi } from '../api/resultado';
import { montarPanel } from '../pruebas/montar';
import { RECARGO_NOCTURNO, ServidorTarifasFalso } from '../pruebas/servidorTarifasFalso';
import { erroresDeCampos, mensajeDeError } from './errores';
import { cobraEnTexto, condicionEnTexto, fechaCorta, fechaHora, pesos, valorInicial, valorRecargo, DATOS } from './textos';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CRLF = String.fromCharCode(13, 10);
const originales = { FormData: globalThis.FormData, File: globalThis.File };

/** El Request de Node no acepta el FormData de jsdom: se usan los de Node, como en la carga por CSV de flota. */
function conFormDataDeNode() {
  beforeAll(async () => {
    const multipart = ['--x', 'Content-Disposition: form-data; name="f"; filename="a.txt"', '', 'hola', '--x--', ''].join(CRLF);
    const formulario = await new Response(multipart, { headers: { 'Content-Type': 'multipart/form-data; boundary=x' } }).formData();
    Object.assign(globalThis, { FormData: formulario.constructor, File: (formulario.get('f') as object).constructor });
  });
  afterAll(() => {
    Object.assign(globalThis, originales);
  });
}

function montar(ruta = '/tarifas') {
  const contexto = montarPanel(ruta, { email: 'admin@andes.example' });
  const tarifas = new ServidorTarifasFalso(contexto.servidor);
  return { ...contexto, tarifas };
}

describe('textos y errores', () => {
  it('cubre las fórmulas, recargos y condiciones restantes', () => {
    const base = { minimo: null, maximo: null };
    expect(cobraEnTexto({ ...base, formula: 'KM', parametros: { banderazo: 1000, por_km: 600 } })).toBe('$1.000 + $600 por km');
    expect(cobraEnTexto({ ...base, formula: 'TIEMPO', parametros: { banderazo: 1000, por_minuto: 100 } })).toBe('$1.000 + $100 por minuto');
    expect(cobraEnTexto({ ...base, formula: 'TRAMOS', parametros: { tramos: [{}] } })).toBe('$0 + valor por km en 1 tramo');
    expect(cobraEnTexto({ ...base, formula: 'TABLA', parametros: { filas: [{}, {}] } })).toBe('tabla con 2 rutas');
    expect(cobraEnTexto({ ...base, formula: 'HEREDADA', parametros: { porcentaje: 20 } })).toBe('+20 % sobre lo que correspondería');
    expect(cobraEnTexto({ formula: 'POR_HORA', parametros: { por_hora: 15000 }, minimo: null, maximo: 90000 })).toBe('$15.000 por hora (máximo $90.000)');
    expect(valorRecargo({ tipo: 'FIJO', valor: 3000, unidad: null, cantidad_incluida: 0, tope: null })).toBe('$3.000');
    expect(valorRecargo({ tipo: 'POR_MINUTO', valor: 200, unidad: null, cantidad_incluida: 0, tope: null })).toBe('$200 por minuto');
    expect(valorRecargo({ tipo: 'POR_KM', valor: 300, unidad: null, cantidad_incluida: 0, tope: null })).toBe('$300 por km');
    expect(valorRecargo({ tipo: 'COSTO_REAL', valor: 0, unidad: null, cantidad_incluida: 0, tope: null })).toBe('Costo real');
    expect(valorRecargo({ tipo: 'POR_UNIDAD', valor: 500, unidad: 'PASAJEROS', cantidad_incluida: 0, tope: null })).toBe('$500 por pasajero');
    expect(condicionEnTexto({ dato: 'canal', operador: 'es', valor: 'WHATSAPP' })).toBe('Canal de la reserva es WhatsApp');
    expect(condicionEnTexto({ dato: 'dia_semana', operador: 'en', valor: [5, 6] })).toBe('Día de la semana está en sáb o dom');
    expect(condicionEnTexto({ dato: 'categoria', operador: 'es', valor: 5 }, { categorias: new Map([[5, 'Van']]) })).toBe('Categoría de vehículo es Van');
    expect(condicionEnTexto({ dato: 'convenio', operador: 'existe', valor: false })).toBe('Sin convenio');
    expect(condicionEnTexto({ dato: 'feriado', operador: 'es', valor: false })).toBe('No es feriado');
    expect(condicionEnTexto({ dato: 'pasajeros', operador: 'mayor', valor: 4 })).toBe('Pasajeros es mayor que 4');
    expect(pesos(null)).toBe('—');
    expect(fechaCorta(null)).toBe('—');
    expect(fechaHora(undefined)).toBe('—');
    expect(fechaCorta('2026-11-20T12:00:00Z')).toBe('20-11-2026');
    const numero = DATOS.find((d) => d.valor === 'maletas')!;
    expect(valorInicial(numero, 'entre')).toEqual([0, 0]);
    expect(valorInicial(DATOS.find((d) => d.valor === 'fecha'), 'entre')).toEqual(['', '']);
    expect(valorInicial(undefined, 'es')).toBe('');
  });

  it('traduce los errores de la API', () => {
    expect(mensajeDeError(new Error('x'))).toMatch(/inesperado/i);
    expect(mensajeDeError(new ErrorApi(0, null))).toMatch(/conexión/i);
    expect(mensajeDeError(new ErrorApi(404, null), 'la regla')).toBe('No se encontró la regla.');
    expect(mensajeDeError(new ErrorApi(403, null))).toBe('No tienes permiso para esta acción de Tarifas.');
    expect(mensajeDeError(new ErrorApi(500, null))).toMatch(/servidor/i);
    expect(mensajeDeError(new ErrorApi(400, { detail: 'No hay un borrador que publicar.' }))).toBe('No hay un borrador que publicar.');
    expect(mensajeDeError(new ErrorApi(409, { detail: 'Ocupado.' }))).toBe('Ocupado.');
    expect(erroresDeCampos(new ErrorApi(400, { precio: ['Debe ser positivo.'] }), ['precio']).campos).toEqual({ precio: 'Debe ser positivo.' });
    expect(erroresDeCampos(new ErrorApi(0, null), ['precio']).generales[0]).toMatch(/conexión/i);
  });
});

describe('peajes estimados', () => {
  conFormDataDeNode();

  it('agrega pórticos, edita su valor, arma un tramo y una franja', async () => {
    const { tarifas } = montar('/tarifas?pestana=peajes');
    tarifas.politicaPeajes = { ...tarifas.politicaPeajes, modo: 'ESTIMADOS' };
    tarifas.listas.zonas = [...tarifas.listas.zonas, { id: 2, nombre: 'Oriente', tipo: 'COMUNAS', comunas: ['13114'], geocerca: null } as never];
    expect(await screen.findByText(/Aún no hay pórticos/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Nuevo pórtico'), 'P1 Costanera');
    await userEvent.click(screen.getByRole('button', { name: /^Agregar$/ }));
    const normal = await screen.findByRole('textbox', { name: 'Normal de P1 Costanera' });
    await userEvent.clear(normal);
    await userEvent.type(normal, '1.200');
    await userEvent.tab();
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/porticos/{id}/')).toEqual([{ valor_normal: 1200 }]));

    const tramos = screen.getByRole('region', { name: 'Tramos' });
    await userEvent.click(within(tramos).getByRole('button', { name: /Agregar tramo/ }));
    expect(within(tramos).getByText('Elige las dos zonas y al menos un pórtico.')).toBeInTheDocument();
    await userEvent.selectOptions(within(tramos).getByLabelText('Entre la zona'), 'Aeropuerto');
    await userEvent.selectOptions(within(tramos).getByLabelText('Y la zona'), 'Oriente');
    await userEvent.click(within(tramos).getByRole('checkbox', { name: 'P1 Costanera' }));
    await userEvent.click(within(tramos).getByRole('button', { name: /Agregar tramo/ }));
    expect(await within(tramos).findByText('Aeropuerto ↔ Oriente')).toBeInTheDocument();

    const franjas = screen.getByRole('region', { name: 'Horarios punta y saturación' });
    await userEvent.click(within(franjas).getByRole('button', { name: /Agregar franja/ }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/franjas-peaje/')).toEqual([{ dias: [0, 1, 2, 3, 4], desde: '07:00', hasta: '10:00', tipo: 'PUNTA' }]));
    expect(await within(franjas).findByText(/Punta: lun, mar, mié, jue, vie 07:00–10:00/)).toBeInTheDocument();
    await userEvent.click(within(franjas).getByRole('button', { name: /Quitar la franja punta/ }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Quitar del borrador' })).getByRole('button', { name: 'Quitar' }));
    await waitFor(() => expect(within(franjas).queryByText(/Punta: lun/)).not.toBeInTheDocument());
  });

  it('monto fijo pagado por la empresa, con el reembolso al conductor', async () => {
    const { tarifas } = montar('/tarifas?pestana=peajes');
    await userEvent.click(await screen.findByRole('radio', { name: /Monto fijo por viaje/ }));
    const monto = await screen.findByLabelText('Monto por viaje');
    await userEvent.clear(monto);
    await userEvent.type(monto, '2500');
    await userEvent.tab();
    await userEvent.click(screen.getByRole('radio', { name: 'La empresa' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Se pagan aparte' }));
    await waitFor(() =>
      expect(tarifas.recibidos('PATCH /api/tarifas/politica-peajes/')).toEqual([
        { modo: 'FIJO', monto_fijo: 2000 },
        { monto_fijo: 2500 },
        { paga: 'EMPRESA' },
        { reembolso: 'PAGO_APARTE' },
      ]),
    );
    expect(await screen.findByText(/al conductor se le devuelven \$2\.500 aparte/)).toBeInTheDocument();
    expect(screen.getByText(/el pasajero paga/)).toHaveTextContent('el pasajero paga $25.000');
  });

  it('importa pórticos desde Excel en dos pasos', async () => {
    const { tarifas } = montar('/tarifas?pestana=peajes');
    tarifas.politicaPeajes = { ...tarifas.politicaPeajes, modo: 'ESTIMADOS' };
    await userEvent.click(await screen.findByRole('button', { name: /Importar desde Excel/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Importar pórticos desde Excel' });
    await userEvent.upload(within(dialogo).getByLabelText('Planilla (.xlsx)'), new File(['x'], 'porticos.xlsx', { type: XLSX }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Revisar planilla' }));
    expect(await within(dialogo).findByText('1 filas listas para guardar.')).toBeInTheDocument();
    tarifas.siguiente('POST /api/tarifas/porticos/importar/', { estado: 200, cuerpo: { filas: [], validas: 1, con_errores: 0, guardadas: 1 } });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Guardar 1 pórticos' }));
    expect(await within(dialogo).findByText('Se guardaron 1 pórticos en el borrador.')).toBeInTheDocument();
  });
});

describe('condiciones de una regla', () => {
  it('arma condiciones de distintos datos y quita una', async () => {
    const { tarifas } = montar('/tarifas/reglas/nueva');
    await userEvent.type(await screen.findByLabelText('Nombre interno'), 'Fin de semana');
    const agregar = screen.getByRole('button', { name: /Agregar condición/ });
    for (let i = 0; i < 5; i++) await userEvent.click(agregar);
    const fila = (n: number) => screen.getByRole('group', { name: `Condición ${n}` });

    await userEvent.selectOptions(within(fila(1)).getByLabelText('Dato'), 'dia_semana');
    await userEvent.click(within(fila(1)).getByRole('button', { name: 'Viernes' }));

    await userEvent.selectOptions(within(fila(2)).getByLabelText('Dato'), 'origen_comuna');
    await userEvent.selectOptions(within(fila(2)).getByLabelText('Operador'), 'en');
    await userEvent.click(within(fila(2)).getByRole('checkbox', { name: 'Providencia' }));

    await userEvent.selectOptions(within(fila(3)).getByLabelText('Dato'), 'feriado');
    await userEvent.selectOptions(within(fila(3)).getByLabelText('Valor'), 'no');

    await userEvent.selectOptions(within(fila(4)).getByLabelText('Dato'), 'pasajeros');
    await userEvent.selectOptions(within(fila(4)).getByLabelText('Operador'), 'entre');
    await userEvent.clear(within(fila(4)).getByLabelText('Hasta'));
    await userEvent.type(within(fila(4)).getByLabelText('Hasta'), '4');

    await userEvent.selectOptions(within(fila(5)).getByLabelText('Dato'), 'maletas');
    await userEvent.clear(within(fila(5)).getByLabelText('Valor'));
    await userEvent.type(within(fila(5)).getByLabelText('Valor'), '3');
    await userEvent.click(within(fila(5)).getByRole('button', { name: 'Quitar la condición 5' }));

    await userEvent.selectOptions(screen.getByLabelText('Fórmula'), 'TRAMOS');
    await userEvent.type(screen.getAllByLabelText('Por km')[0], '900');
    await userEvent.click(screen.getByRole('button', { name: /Agregar tramo/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/reglas/')).toHaveLength(1));
    expect(tarifas.recibidos('POST /api/tarifas/reglas/')[0]).toMatchObject({
      nombre: 'Fin de semana',
      condiciones: [
        { dato: 'dia_semana', operador: 'en', valor: [4, 5, 6] },
        { dato: 'origen_comuna', operador: 'en', valor: ['13123'] },
        { dato: 'feriado', operador: 'es', valor: false },
        { dato: 'pasajeros', operador: 'entre', valor: [0, 4] },
      ],
      formula: 'TRAMOS',
      parametros: { tramos: [{ desde_km: 0, hasta_km: null, por_km: 900 }, { desde_km: null, hasta_km: null, por_km: null }] },
    });
  });

  it('la regla general no tiene condiciones y una regla que no existe lo dice', async () => {
    montar('/tarifas/reglas/20');
    expect(await screen.findByRole('heading', { name: 'Regla general' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Nombre interno')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agregar condición/ })).not.toBeInTheDocument();
  });

  it('una regla inexistente', async () => {
    montar('/tarifas/reglas/999');
    expect(await screen.findByText('No existe esa regla en la tarifa.')).toBeInTheDocument();
  });
});

describe('encabezado, recargos y feriados', () => {
  conFormDataDeNode();

  it('historial con la versión programada y su cancelación', async () => {
    const { tarifas } = montar();
    tarifas.versiones = [
      { id: 3, numero: 3, estado: 'PROGRAMADA', vigente_desde: '2026-12-10T03:00:00Z', usar_precios_fijos: true, nota: 'Alza', creada_por: 'Ana Admin', creada_en: '', publicada_por: 'Ana Admin', publicada_en: '', cambios: {} },
      { id: 1, numero: 1, estado: 'VIGENTE', vigente_desde: '2026-11-20T12:00:00Z', usar_precios_fijos: true, nota: '', creada_por: 'Ana Admin', creada_en: '', publicada_por: 'Ana Admin', publicada_en: '', cambios: { precios_fijos: { agregados: 1, quitados: 0, cambiados: 0 } } },
    ];
    await userEvent.click(await screen.findByRole('button', { name: /Más/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Historial de versiones' }));
    const dialogo = screen.getByRole('dialog', { name: 'Historial de versiones' });
    expect(await within(dialogo).findByText('Precios por ruta: 1 nuevo')).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar la programación' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/programada/cancelar/')).toHaveLength(1));
  });

  it('descartar el borrador pide confirmación y no vuelve a consultar validar', async () => {
    const { servidor, tarifas } = montar();
    tarifas.revision = { ...tarifas.revision, avisos: [{ donde: 'Precios fijos', mensaje: 'Comunas sin precio fijo.', clave: 'sin-precio', aceptado: false }] };
    expect(await screen.findByText(/Comunas sin precio fijo\./)).toBeInTheDocument();
    const previas = servidor.urls.filter((u) => u.includes('/api/tarifas/validar/')).length;
    await userEvent.click(screen.getByRole('button', { name: /Más/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Descartar borrador…' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Descartar el borrador' })).getByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(screen.queryByText(/Borrador con/)).not.toBeInTheDocument());
    expect(screen.queryByText(/Comunas sin precio fijo\./)).not.toBeInTheDocument();
    expect(tarifas.recibidos('DELETE /api/tarifas/borrador/')).toHaveLength(1);
    expect(servidor.urls.filter((u) => u.includes('/api/tarifas/validar/')).length).toBe(previas);
  });

  it('edita y quita un recargo, y agrega un feriado', async () => {
    const { tarifas } = montar('/tarifas?pestana=recargos');
    await userEvent.click(await screen.findByRole('button', { name: 'Editar Nocturno' }));
    const dialogo = screen.getByRole('dialog', { name: 'Editar «Nocturno»' });
    expect(within(dialogo).getByText('Horario')).toBeInTheDocument();
    await userEvent.clear(within(dialogo).getByLabelText('Porcentaje'));
    await userEvent.type(within(dialogo).getByLabelText('Porcentaje'), '25');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Aplicar cambios' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/recargos/{id}/')[0]).toMatchObject({ valor: 25, aplica: 'AUTOMATICO' }));

    await userEvent.click(screen.getByRole('switch', { name: 'Recargo Nocturno' }));
    await waitFor(() => expect(tarifas.recibidos('PATCH /api/tarifas/recargos/{id}/')[1]).toEqual({ activo: false }));

    await userEvent.click(screen.getByRole('button', { name: `Quitar ${RECARGO_NOCTURNO.nombre}` }));
    const quitar = screen.getByRole('dialog', { name: 'Quitar recargo' });
    expect(within(quitar).getByText('Ninguna regla ni precio por ruta lo suma.')).toBeInTheDocument();
    await userEvent.click(within(quitar).getByRole('button', { name: 'Quitar' }));
    expect(await screen.findByText(/Aún no hay recargos/)).toBeInTheDocument();
  });

  it('el calendario (feriados) está en Reglas', async () => {
    montar('/tarifas?pestana=reglas');
    const feriados = await screen.findByRole('region', { name: 'Calendario' });
    await userEvent.click(within(feriados).getByRole('button', { name: 'Agregar feriado' }));
    expect(within(feriados).getByText('Indica la fecha.')).toBeInTheDocument();
    await userEvent.type(within(feriados).getByLabelText('Fecha'), '2026-12-24');
    await userEvent.type(within(feriados).getByLabelText('Motivo'), 'Aniversario');
    await userEvent.click(within(feriados).getByRole('button', { name: 'Agregar feriado' }));
    expect(await within(feriados).findByText('24-12-2026 · Aniversario')).toBeInTheDocument();
  });

  it('importa precios fijos con errores por fila', async () => {
    const { tarifas } = montar();
    tarifas.siguiente('POST /api/tarifas/precios-fijos/importar/', {
      estado: 400,
      cuerpo: { filas: [{ fila: 3, datos: {}, errores: ['Comuna desconocida: Narnia.'] }], validas: 0, con_errores: 1, guardadas: 0 },
    });
    await userEvent.click(await screen.findByRole('tab', { name: 'Precios por ruta' }));
    await userEvent.click(await screen.findByRole('button', { name: /Excel y ajustes/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Importar desde Excel' }));
    const dialogo = screen.getByRole('dialog', { name: 'Importar precios desde Excel' });
    await userEvent.upload(within(dialogo).getByLabelText('Planilla (.xlsx)'), new File(['x'], 'precios.xlsx', { type: XLSX }));
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Revisar planilla' }));
    expect(await within(dialogo).findByText('Comuna desconocida: Narnia.')).toBeInTheDocument();
    expect(within(dialogo).getByText(/1 fila tiene errores/)).toBeInTheDocument();
  });

  it('una zona desde una geocerca', async () => {
    const { tarifas } = montar('/tarifas?pestana=zonas');
    await userEvent.click(await screen.findByRole('button', { name: /Zona dibujada en el mapa/ }));
    const dialogo = screen.getByRole('dialog', { name: 'Zona dibujada en el mapa' });
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar zona' }));
    expect(within(dialogo).getByText('Indica el nombre.')).toBeInTheDocument();
    await userEvent.type(within(dialogo).getByLabelText(/^Nombre/), 'Terminal');
    await userEvent.selectOptions(within(dialogo).getByLabelText(/^Área dibujada en el mapa/), 'SCL');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Agregar zona' }));
    await waitFor(() => expect(tarifas.recibidos('POST /api/tarifas/zonas/')).toEqual([{ nombre: 'Terminal', tipo: 'AREA', comunas: [], geocerca: 9 }]));
  });

  it('si la API falla, lo dice', async () => {
    const { tarifas } = montar('/tarifas?pestana=rutas');
    tarifas.siguiente('GET /api/tarifas/precios-fijos/', { estado: 500, cuerpo: {} });
    expect(await screen.findByText(/servidor/i)).toBeInTheDocument();
  });
});
