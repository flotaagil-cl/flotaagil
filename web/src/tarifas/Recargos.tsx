/** CC-28 (HU-84, pulido): pestaña «Recargos». Los feriados de la empresa están en Reglas › Calendario. */

import { useRef, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { CampoMonto } from '../diseno/CampoMonto';
import { Casilla } from '../diseno/Campo';
import { Interruptor } from '../diseno/Interruptor';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Insignia } from '../diseno/Tarjeta';
import { enfocarPrimerError } from '../diseno/enfocarError';
import { Celda, Esqueleto } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import { useBorrar, useGuardar, useLista, type Condicion, type Recargo } from './api';
import { useAutoguardado } from './autoguardado';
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
    <Dialogo abierto={recargo !== null} titulo={existente ? `Editar «${existente.nombre}»` : 'Nuevo recargo'} ancho="amplio" onCerrar={onCerrar}>
      {recargo !== null && <FormularioRecargo key={existente?.id ?? 'nuevo'} recargo={existente} onCerrar={onCerrar} />}
    </Dialogo>
  );
}

function FormularioRecargo({ recargo, onCerrar }: { recargo?: Recargo; onCerrar: () => void }) {
  const guardar = useGuardar('recargos');
  const formulario = useRef<HTMLFormElement>(null);
  const [nombre, setNombre] = useState(recargo?.nombre ?? '');
  const [tipo, setTipo] = useState<Recargo['tipo']>(recargo?.tipo ?? 'FIJO');
  const [valor, setValor] = useState<number | null>(recargo?.valor ?? null);
  const [unidad, setUnidad] = useState(recargo?.unidad ?? 'MALETAS');
  const [incluida, setIncluida] = useState(String(recargo?.cantidad_incluida ?? 0));
  const [aplica, setAplica] = useState<Recargo['aplica']>(recargo?.aplica ?? 'AUTOMATICO');
  const [lista, setLista] = useState<Condicion[]>(condiciones(recargo?.condiciones));
  const [tope, setTope] = useState<number | null>(recargo?.tope ?? null);
  const [visible, setVisible] = useState(recargo?.visible_pasajero ?? true);
  const [comprobante, setComprobante] = useState(recargo?.requiere_comprobante ?? false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [generales, setGenerales] = useState<string[]>([]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!nombre.trim()) locales.nombre = 'Indica el nombre.';
    if (tipo !== 'COSTO_REAL' && valor === null) locales.valor = 'Indica el valor.';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return enfocarPrimerError(formulario.current);
    guardar.mutate(
      {
        ...(recargo ? { id: recargo.id } : {}),
        nombre: nombre.trim(),
        tipo,
        valor: tipo === 'COSTO_REAL' ? 0 : (valor ?? 0),
        unidad: tipo === 'POR_UNIDAD' ? unidad : null,
        cantidad_incluida: tipo === 'POR_UNIDAD' ? (entero(incluida) ?? 0) : 0,
        aplica,
        condiciones: aplica === 'AUTOMATICO' ? lista : [],
        tope,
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
          {tipo === 'PORCENTAJE' ? (
            <Campo etiqueta="Porcentaje" error={errores.valor}>
              {(control) => (
                <input {...control} inputMode="numeric" value={valor ?? ''} onChange={(e) => setValor(entero(e.target.value.replace(/\D/g, '')))} />
              )}
            </Campo>
          ) : (
            tipo !== 'COSTO_REAL' && <CampoMonto etiqueta="Valor" valor={valor} onCambiar={setValor} error={errores.valor} />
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
          <CampoMonto etiqueta="Tope" valor={tope} onCambiar={setTope} placeholder="Sin tope" error={errores.tope} />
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
          {recargo ? 'Aplicar cambios' : 'Agregar recargo'}
        </Boton>
      </div>
    </form>
  );
}

export function Recargos() {
  const lista = useLista('recargos');
  const guardar = useGuardar('recargos');
  const borrar = useBorrar('recargos');
  const [editando, setEditando] = useState<Recargo | 'nuevo' | null>(null);
  const [porBorrar, setPorBorrar] = useState<Recargo | null>(null);
  const autoguardado = useAutoguardado();
  const reglas = useLista('reglas');
  const rutas = useLista('precios-fijos');
  // Dónde se usa el recargo que se va a quitar (reglas y precios por ruta que lo suman).
  const usos = porBorrar
    ? [
        ...(reglas.data ?? []).filter((r) => (r.recargos ?? []).includes(porBorrar.id)).map((r) => `la regla «${r.nombre}»`),
        ...((rutas.data ?? []).some((p) => (p.recargos ?? []).includes(porBorrar.id)) ? ['precios por ruta'] : []),
      ]
    : [];

  return (
    <div className={t.columna}>
      <div className={t.barra}>
        <p className={t.ayuda}>Los automáticos se suman solos cuando aplican; los demás los agrega quien se indica (despacho, pasajero o conductor).</p>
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
                      <Interruptor
                        etiqueta={`Recargo ${r.nombre}`}
                        activo={r.activo ?? true}
                        onCambiar={(activo) => void autoguardado.guardar(() => guardar.mutateAsync({ id: r.id, activo }))}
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
      <DialogoRecargo recargo={editando} onCerrar={() => setEditando(null)} />
      <Dialogo abierto={porBorrar !== null} titulo="Quitar recargo" onCerrar={() => setPorBorrar(null)}>
        <div className={t.cuerpoDialogo}>
          <p>¿Quitar «{porBorrar?.nombre}» del borrador?</p>
          <p>{usos.length ? `Lo suman: ${usos.join(', ')}. Dejarán de sumarlo.` : 'Ninguna regla ni precio por ruta lo suma.'}</p>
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
