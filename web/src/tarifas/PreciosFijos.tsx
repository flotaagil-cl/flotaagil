/** CC-28 (HU-84): pestaña «Precios fijos». */

import { useMemo, useRef, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Casilla } from '../diseno/Campo';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Segmentado } from '../diseno/Segmentado';
import { Insignia } from '../diseno/Tarjeta';
import { Celda, Esqueleto } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import {
  useBorrar,
  useCategorias,
  useComunas,
  useEditarBorrador,
  useExportarExcel,
  useGuardar,
  useImportarExcel,
  useLista,
  useResumen,
  useRevision,
  type InformeExcel,
  type PrecioFijo,
} from './api';
import { erroresDeCampos, mensajeDeError } from './errores';
import { ajustar, leerMonto, normalizarTexto, pesos } from './textos';
import t from './tarifas.module.css';

function CeldaPrecio({ precio }: { precio: PrecioFijo }) {
  const guardar = useGuardar('precios-fijos');
  const [texto, setTexto] = useState(String(precio.precio));
  const [error, setError] = useState<string>();
  const etiqueta = `Precio de ${precio.origen_nombre} a ${precio.destino_nombre}`;

  function confirmar() {
    const monto = leerMonto(texto);
    if (monto === null) return setError('Indica un monto entero.');
    setError(undefined);
    if (monto === precio.precio) return;
    guardar.mutate({ id: precio.id, precio: monto }, { onError: (e) => setError(mensajeDeError(e)) });
  }

  return (
    <div>
      <input
        className={t.precio}
        aria-label={etiqueta}
        inputMode="numeric"
        value={texto}
        aria-invalid={error ? true : undefined}
        aria-busy={guardar.isPending || undefined}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            confirmar();
          }
        }}
      />
      {error && <span className={panel.secundario} role="alert">{error}</span>}
    </div>
  );
}

/** Origen o destino: una zona del borrador o una comuna del catálogo. */
function SelectorLugar({ etiqueta, valor, onCambiar, error }: { etiqueta: string; valor: string; onCambiar: (v: string) => void; error?: string }) {
  const zonas = useLista('zonas');
  const comunas = useComunas();
  return (
    <Campo etiqueta={etiqueta} error={error}>
      {(control) => (
        <select {...control} value={valor} onChange={(e) => onCambiar(e.target.value)}>
          <option value="">Elige…</option>
          {(zonas.data ?? []).length > 0 && (
            <optgroup label="Zonas">
              {zonas.data!.map((z) => (
                <option key={z.id} value={`z:${z.id}`}>
                  {z.nombre}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Comunas">
            {(comunas.data ?? []).map((c) => (
              <option key={c.codigo} value={`c:${c.codigo}`}>
                {c.nombre}
              </option>
            ))}
          </optgroup>
        </select>
      )}
    </Campo>
  );
}

function lado(valor: string, prefijo: 'origen' | 'destino') {
  if (valor.startsWith('z:')) return { [`${prefijo}_zona`]: Number(valor.slice(2)), [`${prefijo}_comuna`]: null };
  if (valor.startsWith('c:')) return { [`${prefijo}_comuna`]: valor.slice(2), [`${prefijo}_zona`]: null };
  return {};
}

const CAMPOS = ['origen_comuna', 'origen_zona', 'destino_comuna', 'destino_zona', 'precio', 'categoria', 'ambos_sentidos'];

function DialogoAgregar({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const guardar = useGuardar('precios-fijos');
  const categorias = useCategorias();
  const [origen, setOrigen] = useState('');
  const [destino, setDestino] = useState('');
  const [precio, setPrecio] = useState('');
  const [ambos, setAmbos] = useState(true);
  const [categoria, setCategoria] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [generales, setGenerales] = useState<string[]>([]);
  const formulario = useRef<HTMLFormElement>(null);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const monto = leerMonto(precio);
    const locales: Record<string, string> = {};
    if (!origen) locales.origen = 'Elige el origen.';
    if (!destino) locales.destino = 'Elige el destino.';
    if (monto === null) locales.precio = 'Indica un monto entero.';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return;
    guardar.mutate(
      {
        ...lado(origen, 'origen'),
        ...lado(destino, 'destino'),
        precio: monto!,
        ambos_sentidos: ambos,
        categoria: categoria ? Number(categoria) : null,
      } as Partial<PrecioFijo>,
      {
        onSuccess: () => {
          setOrigen('');
          setDestino('');
          setPrecio('');
          onCerrar();
        },
        onError: (error) => {
          const r = erroresDeCampos(error, CAMPOS);
          setErrores({
            origen: r.campos.origen_comuna ?? r.campos.origen_zona,
            destino: r.campos.destino_comuna ?? r.campos.destino_zona,
            precio: r.campos.precio,
            categoria: r.campos.categoria,
          });
          setGenerales(r.generales);
        },
      },
    );
  }

  return (
    <Dialogo abierto={abierto} titulo="Agregar precio fijo" onCerrar={onCerrar}>
      <form ref={formulario} onSubmit={enviar} noValidate>
        <div className={t.cuerpoDialogo}>
          <SelectorLugar etiqueta="Desde" valor={origen} onCambiar={setOrigen} error={errores.origen} />
          <SelectorLugar etiqueta="Hasta" valor={destino} onCambiar={setDestino} error={errores.destino} />
          <Campo etiqueta="Precio" error={errores.precio} ayuda="En pesos, sin decimales.">
            {(control) => <input {...control} inputMode="numeric" value={precio} onChange={(e) => setPrecio(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Vehículo" error={errores.categoria}>
            {(control) => (
              <select {...control} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                <option value="">Todos</option>
                {(categorias.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          <Casilla checked={ambos} onChange={(e) => setAmbos(e.target.checked)}>
            También en el sentido contrario
          </Casilla>
          {generales.length > 0 && <Aviso tipo="error">{generales.join(' ')}</Aviso>}
        </div>
        <div className={t.pieDialogo}>
          <Boton variante="secundario" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={guardar.isPending}>
            Agregar
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

function DialogoImportar({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const importar = useImportarExcel('precios-fijos');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [informe, setInforme] = useState<InformeExcel | null>(null);

  function cerrar() {
    setArchivo(null);
    setInforme(null);
    importar.reset();
    onCerrar();
  }

  function revisar(confirmar: boolean) {
    if (!archivo) return;
    importar.mutate({ archivo, confirmar }, { onSuccess: setInforme });
  }

  return (
    <Dialogo abierto={abierto} titulo="Importar precios desde Excel" onCerrar={cerrar}>
      <div className={t.cuerpoDialogo}>
        <p className={t.ayuda}>
          Columnas: Desde, Hasta, Precio, Ambos sentidos y Vehículo. Descarga la planilla actual para usarla de base. Solo se
          guarda si ninguna fila tiene errores.
        </p>
        <Campo etiqueta="Planilla (.xlsx)">
          {(control) => (
            <input
              {...control}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                setArchivo(e.target.files?.[0] ?? null);
                setInforme(null);
              }}
            />
          )}
        </Campo>
        {importar.isError && <Aviso tipo="error">{mensajeDeError(importar.error)}</Aviso>}
        {informe && (
          <>
            {informe.guardadas > 0 ? (
              <Aviso>Se guardaron {informe.guardadas} precios en el borrador.</Aviso>
            ) : informe.con_errores > 0 ? (
              <Aviso tipo="error">
                {informe.con_errores} {informe.con_errores === 1 ? 'fila tiene' : 'filas tienen'} errores. Corrígelas y vuelve a
                subir la planilla.
              </Aviso>
            ) : (
              <Aviso>{informe.validas} filas listas para guardar.</Aviso>
            )}
            {informe.con_errores > 0 && (
              <div className={t.contenedorTabla}>
                <table className={panel.tabla} aria-label="Filas con errores">
                  <thead>
                    <tr>
                      <th scope="col">Fila</th>
                      <th scope="col">Errores</th>
                    </tr>
                  </thead>
                  <tbody>
                    {informe.filas
                      .filter((f) => f.errores.length)
                      .map((f) => (
                        <tr key={f.fila} data-error="true">
                          <Celda titulo="Fila">{f.fila}</Celda>
                          <Celda titulo="Errores">
                            <ul className={panel.erroresFila}>
                              {f.errores.map((e) => (
                                <li key={e}>{e}</li>
                              ))}
                            </ul>
                          </Celda>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={cerrar}>
          {informe?.guardadas ? 'Cerrar' : 'Cancelar'}
        </Boton>
        {!informe?.guardadas &&
          (informe && informe.con_errores === 0 ? (
            <Boton onClick={() => revisar(true)} cargando={importar.isPending}>
              Guardar {informe.validas} precios
            </Boton>
          ) : (
            <Boton onClick={() => revisar(false)} cargando={importar.isPending} disabled={!archivo}>
              Revisar planilla
            </Boton>
          ))}
      </div>
    </Dialogo>
  );
}

function DialogoAjustar({ abierto, onCerrar, precios }: { abierto: boolean; onCerrar: () => void; precios: PrecioFijo[] }) {
  const guardar = useGuardar('precios-fijos');
  const [sentido, setSentido] = useState<'subir' | 'bajar'>('subir');
  const [porcentaje, setPorcentaje] = useState('5');
  const [redondeo, setRedondeo] = useState('100');
  const [avance, setAvance] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const valor = Number(porcentaje);
  const paso = Number(redondeo) || 0;
  const valido = Number.isInteger(valor) && valor > 0 && valor < (sentido === 'bajar' ? 100 : 1000);
  const ejemplo = precios[0];

  async function aplicar() {
    if (!valido) return setError('Indica un porcentaje entero mayor que 0.');
    setError(undefined);
    setAvance(0);
    try {
      for (const [i, p] of precios.entries()) {
        const nuevo = ajustar(p.precio, valor, sentido === 'subir', paso);
        if (nuevo !== p.precio) await guardar.mutateAsync({ id: p.id, precio: nuevo });
        setAvance(i + 1);
      }
      setAvance(null);
      onCerrar();
    } catch (e) {
      setError(mensajeDeError(e));
      setAvance(null);
    }
  }

  return (
    <Dialogo abierto={abierto} titulo="Ajustar todos los precios" onCerrar={onCerrar}>
      <div className={t.cuerpoDialogo}>
        <Segmentado
          etiqueta="Cambio"
          valor={sentido}
          onCambiar={setSentido}
          opciones={[
            { valor: 'subir', texto: 'Subir' },
            { valor: 'bajar', texto: 'Bajar' },
          ]}
        />
        <div className={t.grilla}>
          <Campo etiqueta="Porcentaje" error={error}>
            {(control) => <input {...control} inputMode="numeric" value={porcentaje} onChange={(e) => setPorcentaje(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Redondear hacia arriba a">
            {(control) => (
              <select {...control} value={redondeo} onChange={(e) => setRedondeo(e.target.value)}>
                <option value="0">Sin redondeo</option>
                <option value="10">$10</option>
                <option value="100">$100</option>
                <option value="500">$500</option>
                <option value="1000">$1.000</option>
              </select>
            )}
          </Campo>
        </div>
        {ejemplo && valido && (
          <p className={t.ayuda} aria-live="polite">
            Ejemplo: {ejemplo.origen_nombre} → {ejemplo.destino_nombre} pasa de {pesos(ejemplo.precio)} a{' '}
            <strong>{pesos(ajustar(ejemplo.precio, valor, sentido === 'subir', paso))}</strong>.
          </p>
        )}
        <p className={t.ayuda}>Se aplica a los {precios.length} precios del borrador. No cambia nada vigente hasta publicar.</p>
        {avance !== null && (
          <p role="status">
            Aplicando {avance} de {precios.length}…
          </p>
        )}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={onCerrar} disabled={avance !== null}>
          Cancelar
        </Boton>
        <Boton onClick={() => void aplicar()} cargando={avance !== null}>
          Aplicar al borrador
        </Boton>
      </div>
    </Dialogo>
  );
}

export function PreciosFijos() {
  const lista = useLista('precios-fijos');
  const categorias = useCategorias();
  const resumen = useResumen();
  const revision = useRevision(true);
  const borrador = useEditarBorrador();
  const borrar = useBorrar('precios-fijos');
  const exportar = useExportarExcel('precios-fijos');
  const [busqueda, setBusqueda] = useState('');
  const [categoria, setCategoria] = useState('');
  const [dialogo, setDialogo] = useState<'agregar' | 'importar' | 'ajustar' | null>(null);
  const [porBorrar, setPorBorrar] = useState<PrecioFijo | null>(null);

  const nombresCategoria = useMemo(() => new Map((categorias.data ?? []).map((c) => [c.id, c.nombre])), [categorias.data]);
  const usarPreciosFijos = resumen.data?.borrador?.usar_precios_fijos ?? true;
  const avisosPrecios = (revision.data?.avisos ?? []).filter((a) => a.donde === 'Precios fijos');

  const filtrados = useMemo(() => {
    const termino = normalizarTexto(busqueda.trim());
    return (lista.data ?? []).filter((p) => {
      if (categoria === 'todos' && p.categoria !== null && p.categoria !== undefined) return false;
      if (categoria && categoria !== 'todos' && String(p.categoria) !== categoria) return false;
      return !termino || normalizarTexto(`${p.origen_nombre} ${p.destino_nombre}`).includes(termino);
    });
  }, [lista.data, busqueda, categoria]);

  return (
    <div className={t.conLateral}>
      <div className={t.columna}>
        <Casilla
          checked={usarPreciosFijos}
          disabled={borrador.isPending}
          onChange={(e) => borrador.mutate({ usar_precios_fijos: e.target.checked })}
        >
          Usar precios fijos (si los apagas, todo se calcula con las reglas)
        </Casilla>
        {borrador.isError && <Aviso tipo="error">{mensajeDeError(borrador.error)}</Aviso>}
        {avisosPrecios.map((a) => (
          <Aviso key={a.mensaje}>{a.mensaje}</Aviso>
        ))}
        <div className={t.barra}>
          <Campo etiqueta="Buscar comuna o zona">
            {(control) => <input {...control} type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Vehículo">
            {(control) => (
              <select {...control} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                <option value="">Todos los precios</option>
                <option value="todos">Solo «Todos»</option>
                {(categorias.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        </div>
        <div className={t.barra}>
          <span />
          <Boton variante="secundario" onClick={() => setDialogo('importar')}>
            <Icono nombre="subir" /> Importar desde Excel
          </Boton>
          <Boton variante="secundario" onClick={() => exportar.mutate()} cargando={exportar.isPending} disabled={!lista.data?.length}>
            <Icono nombre="descargar" /> Descargar Excel
          </Boton>
          <Boton variante="secundario" onClick={() => setDialogo('ajustar')} disabled={!lista.data?.length}>
            Ajustar todos
          </Boton>
          <Boton onClick={() => setDialogo('agregar')}>
            <Icono nombre="mas" /> Agregar precio
          </Boton>
        </div>
        {exportar.isError && <Aviso tipo="error">{mensajeDeError(exportar.error)}</Aviso>}
        {borrar.isError && <Aviso tipo="error">{mensajeDeError(borrar.error)}</Aviso>}

        {lista.isPending ? (
          <Esqueleto etiqueta="Cargando precios fijos" columnas={6} />
        ) : lista.isError ? (
          <Aviso tipo="error">{mensajeDeError(lista.error, 'los precios fijos')}</Aviso>
        ) : !lista.data.length ? (
          <div className={panel.vacio}>
            <p>Aún no hay precios fijos. Agrega el primero o impórtalos desde Excel.</p>
          </div>
        ) : !filtrados.length ? (
          <div className={panel.vacio}>
            <p>Ningún precio calza con la búsqueda.</p>
          </div>
        ) : (
          <div className={t.contenedorTabla}>
            <table className={panel.tabla} aria-label="Precios fijos">
              <thead>
                <tr>
                  <th scope="col">Desde</th>
                  <th scope="col">Hasta</th>
                  <th scope="col">Precio</th>
                  <th scope="col">Sentido</th>
                  <th scope="col">Vehículo</th>
                  <th scope="col">
                    <span className="solo-lector">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((p) => (
                  <tr key={p.id}>
                    <Celda titulo="Desde">
                      {p.origen_nombre} {p.origen_zona ? <Insignia tono="neutra">Zona</Insignia> : null}
                    </Celda>
                    <Celda titulo="Hasta">
                      {p.destino_nombre} {p.destino_zona ? <Insignia tono="neutra">Zona</Insignia> : null}
                    </Celda>
                    <Celda titulo="Precio">
                      <CeldaPrecio key={`${p.id}-${p.precio}`} precio={p} />
                    </Celda>
                    <Celda titulo="Sentido">{p.ambos_sentidos ? 'Ida y vuelta' : 'Solo ida'}</Celda>
                    <Celda titulo="Vehículo">{p.categoria ? (nombresCategoria.get(p.categoria) ?? '—') : 'Todos'}</Celda>
                    <Celda titulo="Acciones">
                      <button
                        type="button"
                        className={t.botonIcono}
                        aria-label={`Quitar el precio de ${p.origen_nombre} a ${p.destino_nombre}`}
                        onClick={() => setPorBorrar(p)}
                      >
                        <Icono nombre="basurero" />
                      </button>
                    </Celda>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <aside className={t.lateral} aria-labelledby="como-se-calcula">
        <h2 id="como-se-calcula">Cómo se calcula cada viaje</h2>
        <ol>
          <li>Una regla marcada «Pasa por encima de los precios fijos», si calza.</li>
          <li>El precio fijo de la ruta: primero el del vehículo pedido, la comuna antes que la zona.</li>
          <li>La primera regla que calce, en el orden de la lista.</li>
          <li>La regla general.</li>
        </ol>
        <p className={t.ayuda}>Después se aplican mínimo y máximo, descuento, recargos, redondeo hacia arriba y peajes.</p>
      </aside>

      <DialogoAgregar abierto={dialogo === 'agregar'} onCerrar={() => setDialogo(null)} />
      <DialogoImportar abierto={dialogo === 'importar'} onCerrar={() => setDialogo(null)} />
      <DialogoAjustar abierto={dialogo === 'ajustar'} onCerrar={() => setDialogo(null)} precios={lista.data ?? []} />
      <Dialogo abierto={porBorrar !== null} titulo="Quitar precio fijo" onCerrar={() => setPorBorrar(null)}>
        <div className={t.cuerpoDialogo}>
          <p>
            ¿Quitar el precio de {porBorrar?.origen_nombre} a {porBorrar?.destino_nombre} ({pesos(porBorrar?.precio)}) del
            borrador?
          </p>
        </div>
        <div className={t.pieDialogo}>
          <Boton variante="secundario" onClick={() => setPorBorrar(null)}>
            Cancelar
          </Boton>
          <Boton
            variante="peligro"
            cargando={borrar.isPending}
            onClick={() => borrar.mutate(porBorrar!.id, { onSettled: () => setPorBorrar(null) })}
          >
            Quitar
          </Boton>
        </div>
      </Dialogo>
    </div>
  );
}
