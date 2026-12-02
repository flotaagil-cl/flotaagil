/** CC-28 (HU-84): pestaña «Recargos» y los feriados propios de la empresa (los nacionales vienen solos). */

import { useRef, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Casilla } from '../diseno/Campo';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Insignia } from '../diseno/Tarjeta';
import { enfocarPrimerError } from '../diseno/enfocarError';
import { Celda, Esqueleto } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import { formatearFecha } from '../hora/hora';
import { useBorrar, useGuardar, useLista, type Condicion, type Recargo } from './api';
import { EditorCondiciones } from './EditorCondiciones';
import { erroresDeCampos, mensajeDeError } from './errores';
import { condicionEnTexto, condiciones, QUIEN_APLICA, TIPOS_RECARGO, valorRecargo } from './textos';
import t from './tarifas.module.css';

const CAMPOS = ['nombre', 'tipo', 'valor', 'unidad', 'cantidad_incluida', 'aplica', 'condiciones', 'tope', 'visible_pasajero', 'requiere_comprobante', 'activo'];
const TONO_APLICA = { AUTOMATICO: 'info', DESPACHO: 'neutra', PASAJERO: 'ok', CONDUCTOR: 'revision' } as const;

const entero = (texto: string) => (texto.trim() === '' ? null : Number(texto.replace(/[$.\s]/g, '')));

function DialogoRecargo({ recargo, onCerrar }: { recargo: Recargo | 'nuevo' | null; onCerrar: () => void }) {
  const existente = recargo && recargo !== 'nuevo' ? recargo : undefined;
  return (
    <Dialogo abierto={recargo !== null} titulo={existente ? `Editar «${existente.nombre}»` : 'Nuevo recargo'} onCerrar={onCerrar}>
      {recargo !== null && <FormularioRecargo key={existente?.id ?? 'nuevo'} recargo={existente} onCerrar={onCerrar} />}
    </Dialogo>
  );
}

function FormularioRecargo({ recargo, onCerrar }: { recargo?: Recargo; onCerrar: () => void }) {
  const guardar = useGuardar('recargos');
  const formulario = useRef<HTMLFormElement>(null);
  const [nombre, setNombre] = useState(recargo?.nombre ?? '');
  const [tipo, setTipo] = useState<Recargo['tipo']>(recargo?.tipo ?? 'FIJO');
  const [valor, setValor] = useState(String(recargo?.valor ?? ''));
  const [unidad, setUnidad] = useState(recargo?.unidad ?? 'MALETAS');
  const [incluida, setIncluida] = useState(String(recargo?.cantidad_incluida ?? 0));
  const [aplica, setAplica] = useState<Recargo['aplica']>(recargo?.aplica ?? 'AUTOMATICO');
  const [lista, setLista] = useState<Condicion[]>(condiciones(recargo?.condiciones));
  const [tope, setTope] = useState(recargo?.tope ? String(recargo.tope) : '');
  const [visible, setVisible] = useState(recargo?.visible_pasajero ?? true);
  const [comprobante, setComprobante] = useState(recargo?.requiere_comprobante ?? false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [generales, setGenerales] = useState<string[]>([]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!nombre.trim()) locales.nombre = 'Indica el nombre.';
    if (tipo !== 'COSTO_REAL' && entero(valor) === null) locales.valor = 'Indica el valor.';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return enfocarPrimerError(formulario.current);
    guardar.mutate(
      {
        ...(recargo ? { id: recargo.id } : {}),
        nombre: nombre.trim(),
        tipo,
        valor: tipo === 'COSTO_REAL' ? 0 : (entero(valor) ?? 0),
        unidad: tipo === 'POR_UNIDAD' ? unidad : null,
        cantidad_incluida: tipo === 'POR_UNIDAD' ? (entero(incluida) ?? 0) : 0,
        aplica,
        condiciones: aplica === 'AUTOMATICO' ? lista : [],
        tope: entero(tope),
        visible_pasajero: visible,
        requiere_comprobante: comprobante,
      } as Partial<Recargo> & { id?: number },
      {
        onSuccess: onCerrar,
        onError: (error) => {
          const r = erroresDeCampos(error, CAMPOS);
          setErrores(r.campos);
          setGenerales(r.generales);
          enfocarPrimerError(formulario.current);
        },
      },
    );
  }

  return (
    <form ref={formulario} onSubmit={enviar} noValidate>
      <div className={t.cuerpoDialogo}>
        <Campo etiqueta="Nombre" error={errores.nombre}>
          {(control) => <input {...control} maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} />}
        </Campo>
        <div className={t.grilla}>
          <Campo etiqueta="Tipo" error={errores.tipo}>
            {(control) => (
              <select {...control} value={tipo} onChange={(e) => setTipo(e.target.value as Recargo['tipo'])}>
                {TIPOS_RECARGO.map((x) => (
                  <option key={x.valor} value={x.valor}>
                    {x.texto}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          {tipo !== 'COSTO_REAL' && (
            <Campo etiqueta={tipo === 'PORCENTAJE' ? 'Porcentaje' : 'Valor'} error={errores.valor}>
              {(control) => <input {...control} inputMode="numeric" value={valor} onChange={(e) => setValor(e.target.value)} />}
            </Campo>
          )}
          {tipo === 'POR_UNIDAD' && (
            <>
              <Campo etiqueta="Por cada" error={errores.unidad}>
                {(control) => (
                  <select {...control} value={unidad ?? 'MALETAS'} onChange={(e) => setUnidad(e.target.value as typeof unidad)}>
                    <option value="MALETAS">Maleta</option>
                    <option value="PASAJEROS">Pasajero</option>
                  </select>
                )}
              </Campo>
              <Campo etiqueta="Incluidas sin cobro" error={errores.cantidad_incluida}>
                {(control) => <input {...control} type="number" min={0} value={incluida} onChange={(e) => setIncluida(e.target.value)} />}
              </Campo>
            </>
          )}
          <Campo etiqueta="Tope (opcional)" error={errores.tope}>
            {(control) => <input {...control} inputMode="numeric" value={tope} onChange={(e) => setTope(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Lo aplica" error={errores.aplica}>
            {(control) => (
              <select {...control} value={aplica} onChange={(e) => setAplica(e.target.value as Recargo['aplica'])}>
                {QUIEN_APLICA.map((x) => (
                  <option key={x.valor} value={x.valor}>
                    {x.texto}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        </div>
        {aplica === 'AUTOMATICO' && (
          <fieldset className={t.seccion}>
            <legend>Cuándo se suma</legend>
            <EditorCondiciones condiciones={lista} onCambiar={setLista} error={errores.condiciones} />
          </fieldset>
        )}
        <Casilla checked={visible} onChange={(e) => setVisible(e.target.checked)}>
          El pasajero lo ve en el desglose
        </Casilla>
        <Casilla checked={comprobante} onChange={(e) => setComprobante(e.target.checked)}>
          Pide foto o comprobante
        </Casilla>
        {generales.length > 0 && <Aviso tipo="error">{generales.join(' ')}</Aviso>}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={onCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardar.isPending}>
          Guardar
        </Boton>
      </div>
    </form>
  );
}

function Feriados() {
  const lista = useLista('feriados');
  const guardar = useGuardar('feriados');
  const borrar = useBorrar('feriados');
  const [fecha, setFecha] = useState('');
  const [nombre, setNombre] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});

  function agregar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!fecha) locales.fecha = 'Indica la fecha.';
    if (!nombre.trim()) locales.nombre = 'Indica el motivo.';
    setErrores(locales);
    if (Object.keys(locales).length) return;
    guardar.mutate(
      { fecha, nombre: nombre.trim() },
      {
        onSuccess: () => {
          setFecha('');
          setNombre('');
        },
        onError: (error) => setErrores(erroresDeCampos(error, ['fecha', 'nombre']).campos),
      },
    );
  }

  return (
    <section className={t.seccion} aria-labelledby="feriados-titulo">
      <h2 id="feriados-titulo">Feriados de la empresa</h2>
      <p className={t.ayuda}>Los feriados nacionales ya están incluidos. Agrega aquí los propios (por ejemplo, un aniversario de la ciudad).</p>
      <form onSubmit={agregar} className={`${t.barra} ${t.barraFeriados}`} noValidate>
        <Campo etiqueta="Fecha" error={errores.fecha}>
          {(control) => <input {...control} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />}
        </Campo>
        <Campo etiqueta="Motivo" error={errores.nombre}>
          {(control) => <input {...control} maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} />}
        </Campo>
        <Boton type="submit" variante="secundario" cargando={guardar.isPending}>
          Agregar feriado
        </Boton>
      </form>
      {(lista.data ?? []).length > 0 && (
        <ul className={t.chips} aria-label="Feriados de la empresa">
          {lista.data!.map((f) => (
            <li key={f.id} className={t.chip}>
              {formatearFecha(f.fecha)} · {f.nombre}
              <button type="button" className={t.botonIcono} aria-label={`Quitar el feriado ${f.nombre}`} onClick={() => borrar.mutate(f.id)}>
                <Icono nombre="cerrar" tamano={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {borrar.isError && <Aviso tipo="error">{mensajeDeError(borrar.error)}</Aviso>}
    </section>
  );
}

export function Recargos() {
  const lista = useLista('recargos');
  const guardar = useGuardar('recargos');
  const borrar = useBorrar('recargos');
  const [editando, setEditando] = useState<Recargo | 'nuevo' | null>(null);
  const [porBorrar, setPorBorrar] = useState<Recargo | null>(null);

  return (
    <div className={t.columna}>
      <div className={t.barra}>
        <p className={t.ayuda}>Los automáticos se suman solos cuando calzan; los demás los agrega quien se indica.</p>
        <Boton onClick={() => setEditando('nuevo')}>
          <Icono nombre="mas" /> Agregar recargo
        </Boton>
      </div>
      {(guardar.isError || borrar.isError) && <Aviso tipo="error">{mensajeDeError(guardar.error ?? borrar.error)}</Aviso>}
      {lista.isPending ? (
        <Esqueleto etiqueta="Cargando recargos" columnas={6} />
      ) : lista.isError ? (
        <Aviso tipo="error">{mensajeDeError(lista.error, 'los recargos')}</Aviso>
      ) : !lista.data.length ? (
        <div className={panel.vacio}>
          <p>Aún no hay recargos. Agrega el primero, por ejemplo «Nocturno» o «Maleta extra».</p>
        </div>
      ) : (
        <div className={t.contenedorTabla}>
          <table className={panel.tabla} aria-label="Recargos">
            <thead>
              <tr>
                <th scope="col">Recargo</th>
                <th scope="col">Valor</th>
                <th scope="col">Cuándo</th>
                <th scope="col">Lo aplica</th>
                <th scope="col">Activo</th>
                <th scope="col">
                  <span className="solo-lector">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lista.data.map((r) => {
                const cuando = condiciones(r.condiciones);
                return (
                  <tr key={r.id}>
                    <Celda titulo="Recargo">
                      {r.nombre}
                      {!r.visible_pasajero && <span className={panel.secundario}>No lo ve el pasajero</span>}
                    </Celda>
                    <Celda titulo="Valor">{valorRecargo(r)}</Celda>
                    <Celda titulo="Cuándo">
                      {r.aplica !== 'AUTOMATICO' ? 'Cuando lo agregan' : cuando.length ? cuando.map((c) => condicionEnTexto(c)).join(' y ') : 'Siempre'}
                    </Celda>
                    <Celda titulo="Lo aplica">
                      <Insignia tono={TONO_APLICA[r.aplica]}>{QUIEN_APLICA.find((q) => q.valor === r.aplica)?.texto}</Insignia>
                    </Celda>
                    <Celda titulo="Activo">
                      <input
                        type="checkbox"
                        aria-label={`${r.nombre} activo`}
                        checked={r.activo ?? true}
                        onChange={(e) => guardar.mutate({ id: r.id, activo: e.target.checked })}
                      />
                    </Celda>
                    <Celda titulo="Acciones">
                      <div className={t.accionesFila}>
                        <button type="button" className={t.botonIcono} aria-label={`Editar ${r.nombre}`} onClick={() => setEditando(r)}>
                          <Icono nombre="configuracion" />
                        </button>
                        <button type="button" className={t.botonIcono} aria-label={`Quitar ${r.nombre}`} onClick={() => setPorBorrar(r)}>
                          <Icono nombre="basurero" />
                        </button>
                      </div>
                    </Celda>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Feriados />
      <DialogoRecargo recargo={editando} onCerrar={() => setEditando(null)} />
      <Dialogo abierto={porBorrar !== null} titulo="Quitar recargo" onCerrar={() => setPorBorrar(null)}>
        <div className={t.cuerpoDialogo}>
          <p>¿Quitar «{porBorrar?.nombre}» del borrador? Las reglas y precios que lo suman dejarán de sumarlo.</p>
        </div>
        <div className={t.pieDialogo}>
          <Boton variante="secundario" onClick={() => setPorBorrar(null)}>
            Cancelar
          </Boton>
          <Boton variante="peligro" cargando={borrar.isPending} onClick={() => borrar.mutate(porBorrar!.id, { onSettled: () => setPorBorrar(null) })}>
            Quitar
          </Boton>
        </div>
      </Dialogo>
    </div>
  );
}
