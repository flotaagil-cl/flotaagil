/** CC-28 (HU-84): filas «dato + operador + valor» de una regla o un recargo automático. */

import { useId, useState } from 'react';
import { Boton } from '../diseno/Boton';
import { Icono } from '../diseno/Icono';
import { Campo } from '../formularios/Campo';
import { useCategorias, useComunas, useLista, type Condicion } from './api';
import { CANALES, DATOS, DIAS, normalizarTexto, OPERADORES, valorInicial, type Dato } from './textos';
import t from './tarifas.module.css';

interface Opcion {
  valor: string;
  texto: string;
}

function useOpciones(dato: Dato | undefined): Opcion[] {
  const zonas = useLista('zonas');
  const comunas = useComunas();
  const categorias = useCategorias();
  switch (dato?.tipo) {
    case 'zona':
      return (zonas.data ?? []).map((z) => ({ valor: z.nombre, texto: z.nombre }));
    case 'comuna':
      return (comunas.data ?? []).map((c) => ({ valor: c.codigo, texto: c.nombre }));
    case 'categoria':
      return (categorias.data ?? []).map((c) => ({ valor: String(c.id), texto: c.nombre }));
    case 'canal':
      return CANALES;
    case 'dias':
      return DIAS.map((d, i) => ({ valor: String(i), texto: d }));
    default:
      return [];
  }
}

const INICIALES_DIAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

function numerico(dato: Dato) {
  return dato.tipo === 'categoria' || dato.tipo === 'dias';
}

function ValorCondicion({ dato, condicion, onCambiar, error }: { dato: Dato; condicion: Condicion; onCambiar: (v: unknown) => void; error?: string }) {
  const opciones = useOpciones(dato);
  const [filtro, setFiltro] = useState('');
  const id = useId();
  const varios = condicion.operador === 'en' || condicion.operador === 'no_en';
  const convertir = (v: string) => (numerico(dato) ? Number(v) : v);

  if (dato.tipo === 'sino' || dato.tipo === 'convenio') {
    return (
      <Campo etiqueta="Valor" error={error}>
        {(control) => (
          <select {...control} value={condicion.valor ? 'si' : 'no'} onChange={(e) => onCambiar(e.target.value === 'si')}>
            <option value="si">Sí</option>
            <option value="no">No</option>
          </select>
        )}
      </Campo>
    );
  }
  if (dato.tipo === 'horas' || dato.tipo === 'fechas' || (dato.tipo === 'numero' && condicion.operador === 'entre')) {
    const par = Array.isArray(condicion.valor) ? condicion.valor : ['', ''];
    const tipo = dato.tipo === 'horas' ? 'time' : dato.tipo === 'fechas' ? 'date' : 'number';
    const leer = (v: string) => (dato.tipo === 'numero' ? Number(v.replace(',', '.')) : v);
    return (
      <div className={t.grilla}>
        <Campo etiqueta="Desde" error={error}>
          {(control) => <input {...control} type={tipo} value={String(par[0] ?? '')} onChange={(e) => onCambiar([leer(e.target.value), par[1]])} />}
        </Campo>
        <Campo etiqueta="Hasta">
          {(control) => <input {...control} type={tipo} value={String(par[1] ?? '')} onChange={(e) => onCambiar([par[0], leer(e.target.value)])} />}
        </Campo>
      </div>
    );
  }
  if (dato.tipo === 'numero') {
    return (
      <Campo etiqueta="Valor" error={error}>
        {(control) => (
          <input
            {...control}
            type="number"
            min={0}
            step={dato.valor === 'distancia_km' ? 0.1 : 1}
            value={String(condicion.valor ?? '')}
            onChange={(e) => onCambiar(Number(e.target.value))}
          />
        )}
      </Campo>
    );
  }
  if (dato.tipo === 'dias') {
    const elegidos = new Set((Array.isArray(condicion.valor) ? condicion.valor : []).map(Number));
    const alternar = (i: number) =>
      onCambiar((elegidos.has(i) ? [...elegidos].filter((x) => x !== i) : [...elegidos, i]).sort((x, y) => x - y));
    return (
      <fieldset className={t.seccion} aria-describedby={error ? `${id}-error` : undefined}>
        <legend>Días</legend>
        <div className={t.dias}>
          {DIAS.map((dia, i) => (
            <button key={dia} type="button" className={t.dia} aria-pressed={elegidos.has(i)} aria-label={dia} title={dia} onClick={() => alternar(i)}>
              {INICIALES_DIAS[i]}
            </button>
          ))}
        </div>
        {error && (
          <p id={`${id}-error`} className={t.errores} role="alert">
            {error}
          </p>
        )}
      </fieldset>
    );
  }

  if (varios) {
    const elegidos = new Set((Array.isArray(condicion.valor) ? condicion.valor : []).map(String));
    const termino = normalizarTexto(filtro.trim());
    const visibles = opciones.filter((o) => !termino || normalizarTexto(o.texto).includes(termino));
    return (
      <fieldset className={t.seccion} aria-describedby={error ? `${id}-error` : undefined}>
        <legend>Valores</legend>
        {opciones.length > 12 && (
          <Campo etiqueta="Buscar">
            {(control) => <input {...control} type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} />}
          </Campo>
        )}
        <div className={t.multiple}>
          {visibles.map((o) => (
            <label key={o.valor} className={t.opcion}>
              <input
                type="checkbox"
                checked={elegidos.has(o.valor)}
                onChange={(e) => {
                  const siguiente = new Set(elegidos);
                  if (e.target.checked) siguiente.add(o.valor);
                  else siguiente.delete(o.valor);
                  onCambiar(opciones.filter((x) => siguiente.has(x.valor)).map((x) => convertir(x.valor)));
                }}
              />
              {o.texto}
            </label>
          ))}
          {!visibles.length && <p className={t.ayuda}>No hay opciones.</p>}
        </div>
        {error && (
          <p id={`${id}-error`} className={t.errores}>
            {error}
          </p>
        )}
      </fieldset>
    );
  }
  return (
    <Campo etiqueta="Valor" error={error}>
      {(control) => (
        <select {...control} value={String(condicion.valor ?? '')} onChange={(e) => onCambiar(convertir(e.target.value))}>
          <option value="">Elige…</option>
          {opciones.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.texto}
            </option>
          ))}
        </select>
      )}
    </Campo>
  );
}

interface Props {
  condiciones: Condicion[];
  onCambiar: (condiciones: Condicion[]) => void;
  /** Error del backend para el campo `condiciones` (uno solo, con la fila en el texto). */
  error?: string;
  /** Datos que no aplican (por ejemplo, un recargo no usa la zona). */
  sinDatos?: string[];
}

export function EditorCondiciones({ condiciones, onCambiar, error, sinDatos = [] }: Props) {
  const datos = DATOS.filter((d) => !sinDatos.includes(d.valor));

  function cambiar(indice: number, cambio: Partial<Condicion>) {
    onCambiar(condiciones.map((c, i) => (i === indice ? { ...c, ...cambio } : c)));
  }

  return (
    <div className={t.columna}>
      {condiciones.length === 0 && <p className={t.ayuda}>Sin condiciones: aplica a todos los viajes.</p>}
      {condiciones.map((condicion, indice) => {
        const dato = DATOS.find((d) => d.valor === condicion.dato);
        return (
          <div key={indice} className={t.condicion} role="group" aria-label={`Condición ${indice + 1}`}>
            <Campo etiqueta="Dato">
              {(control) => (
                <select
                  {...control}
                  value={condicion.dato}
                  onChange={(e) => {
                    const nuevo = DATOS.find((d) => d.valor === e.target.value)!;
                    const operador = nuevo.operadores[0];
                    cambiar(indice, { dato: nuevo.valor, operador, valor: valorInicial(nuevo, operador) });
                  }}
                >
                  {datos.map((d) => (
                    <option key={d.valor} value={d.valor}>
                      {d.texto}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            <Campo etiqueta="Operador">
              {(control) => (
                <select
                  {...control}
                  value={condicion.operador}
                  onChange={(e) => {
                    const operador = e.target.value;
                    const cambiaForma = (operador === 'en' || operador === 'no_en') !== (condicion.operador === 'en' || condicion.operador === 'no_en');
                    const entre = (operador === 'entre') !== (condicion.operador === 'entre');
                    cambiar(indice, { operador, ...(cambiaForma || entre ? { valor: valorInicial(dato, operador) } : {}) });
                  }}
                >
                  {(dato?.operadores ?? []).map((o) => (
                    <option key={o} value={o}>
                      {OPERADORES[o]}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            {dato ? <ValorCondicion dato={dato} condicion={condicion} onCambiar={(valor) => cambiar(indice, { valor })} /> : <span />}
            <button
              type="button"
              className={t.botonIcono}
              aria-label={`Quitar la condición ${indice + 1}`}
              onClick={() => onCambiar(condiciones.filter((_, i) => i !== indice))}
            >
              <Icono nombre="basurero" />
            </button>
          </div>
        );
      })}
      {error && (
        <p className={t.errores} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
      <div>
        <Boton
          variante="secundario"
          onClick={() => {
            const dato = datos[0];
            onCambiar([...condiciones, { dato: dato.valor, operador: dato.operadores[0], valor: valorInicial(dato, dato.operadores[0]) }]);
          }}
        >
          <Icono nombre="mas" /> Agregar condición
        </Boton>
      </div>
    </div>
  );
}
