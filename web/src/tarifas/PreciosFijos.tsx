/**
 * CC-28 (HU-84, pulido): pestaña «Precios por ruta» (en la API, precios-fijos). Un monto cerrado entre dos
 * lugares. El precio de la tabla y el interruptor se guardan solos en el borrador.
 */

import { useMemo, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from './BotonPanel';
import { CampoMonto } from '../diseno/CampoMonto';
import { Casilla } from '../diseno/Campo';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Interruptor } from '../diseno/Interruptor';
import { MenuAcciones } from '../diseno/MenuAcciones';
import { Segmentado } from '../diseno/Segmentado';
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
import { useAutoguardado } from './autoguardado';
import { CampoLugar } from './CampoLugar';
import { erroresDeCampos, mensajeDeError } from './errores';
import { Simulador } from './Simulador';
import { ajustar, normalizarTexto, pesos } from './textos';
import { viajeDeRuta, type Prueba } from './viajeDePrueba';
import t from './tarifas.module.css';

function CeldaPrecio({ precio }: { precio: PrecioFijo }) {
  const guardar = useGuardar('precios-fijos');
  const { guardar: autoguardar, pendiente } = useAutoguardado();
  const [monto, setMonto] = useState<number | null>(precio.precio);
  const [error, setError] = useState<string>();

  function confirmar() {
    if (monto === null) return setError('Indica un monto.');
    setError(undefined);
    if (monto === precio.precio) return pendiente(false);
    void autoguardar(() => guardar.mutateAsync({ id: precio.id, precio: monto }));
  }

  return (
    <div className={t.precioTabla}>
      <CampoMonto
        etiqueta={`Precio de ${precio.origen_nombre} a ${precio.destino_nombre}`}
        etiquetaOculta
        valor={monto}
        onCambiar={(valor) => {
          setMonto(valor);
          pendiente(true);
        }}
        onBlur={confirmar}
        error={error}
      />
    </div>
  );
}

function lado(valor: string, prefijo: 'origen' | 'destino') {
  if (valor.startsWith('z:')) return { [`${prefijo}_zona`]: Number(valor.slice(2)), [`${prefijo}_comuna`]: null };
  if (valor.startsWith('c:')) return { [`${prefijo}_comuna`]: valor.slice(2), [`${prefijo}_zona`]: null };
  return {};
}

const valorLugar = (zona?: number | null, comuna?: string | null) => (zona ? `z:${zona}` : comuna ? `c:${comuna}` : '');

const CAMPOS = ['origen_comuna', 'origen_zona', 'destino_comuna', 'destino_zona', 'precio', 'categoria', 'ambos_sentidos'];

/** Agregar o editar una ruta (Desde, Hasta, Precio, Vehículo y sentido). */
function DialogoRuta({ ruta, onCerrar }: { ruta: PrecioFijo | 'nueva' | null; onCerrar: () => void }) {
  const existente = ruta && ruta !== 'nueva' ? ruta : undefined;
  return (
    <Dialogo abierto={ruta !== null} titulo={existente ? 'Editar precio por ruta' : 'Agregar precio por ruta'} ancho="amplio" onCerrar={onCerrar}>
      {ruta !== null && <FormularioRuta key={existente?.id ?? 'nueva'} ruta={existente} onCerrar={onCerrar} />}
    </Dialogo>
  );
}

function FormularioRuta({ ruta, onCerrar }: { ruta?: PrecioFijo; onCerrar: () => void }) {
  const guardar = useGuardar('precios-fijos');
  const categorias = useCategorias();
  const [origen, setOrigen] = useState(valorLugar(ruta?.origen_zona, ruta?.origen_comuna));
  const [destino, setDestino] = useState(valorLugar(ruta?.destino_zona, ruta?.destino_comuna));
  const [precio, setPrecio] = useState<number | null>(ruta?.precio ?? null);
  const [ambos, setAmbos] = useState(ruta?.ambos_sentidos ?? true);
  const [categoria, setCategoria] = useState(ruta?.categoria ? String(ruta.categoria) : '');
  const [errores, setErrores] = useState<Record<string, string | undefined>>({});
  const [generales, setGenerales] = useState<string[]>([]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!origen) locales.origen = 'Elige el origen.';
    if (!destino) locales.destino = 'Elige el destino.';
    if (precio === null) locales.precio = 'Indica el precio.';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return;
    guardar.mutate(
      {
        ...(ruta ? { id: ruta.id } : {}),
        ...lado(origen, 'origen'),
        ...lado(destino, 'destino'),
        precio: precio!,
        ambos_sentidos: ambos,
        categoria: categoria ? Number(categoria) : null,
      } as Partial<PrecioFijo> & { id?: number },
      {
        onSuccess: onCerrar,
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
    <form onSubmit={enviar} noValidate>
      <div className={t.cuerpoDialogo}>
        <CampoLugar etiqueta="Desde" valor={origen} onCambiar={setOrigen} error={errores.origen} />
        <CampoLugar etiqueta="Hasta" valor={destino} onCambiar={setDestino} error={errores.destino} />
        <CampoMonto etiqueta="Precio" valor={precio} onCambiar={setPrecio} placeholder="$25.000" error={errores.precio} />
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
          {ruta ? 'Aplicar cambios' : 'Agregar'}
        </Boton>
      </div>
    </form>
  );
}

/** «Agregar estas rutas»: un precio desde un lugar a cada comuna con reservas y sin precio. */
function DialogoComunasSinPrecio({ abierto, codigos, onCerrar }: { abierto: boolean; codigos: string[]; onCerrar: () => void }) {
  const guardar = useGuardar('precios-fijos');
  const comunas = useComunas();
  const [origen, setOrigen] = useState('');
  const [montos, setMontos] = useState<Record<string, number | null>>({});
  const [error, setError] = useState<string>();
  const [guardando, setGuardando] = useState(false);
  const nombre = (codigo: string) => comunas.data?.find((c) => c.codigo === codigo)?.nombre ?? codigo;
  const listos = codigos.filter((c) => montos[c] != null);

  async function agregar() {
    if (!origen) return setError('Elige desde dónde.');
    if (!listos.length) return setError('Indica el precio de al menos una comuna.');
    setError(undefined);
    setGuardando(true);
    try {
      for (const codigo of listos) {
        await guardar.mutateAsync({ ...lado(origen, 'origen'), destino_comuna: codigo, destino_zona: null, precio: montos[codigo]!, ambos_sentidos: true } as Partial<PrecioFijo>);
      }
      onCerrar();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialogo abierto={abierto} titulo="Agregar rutas a comunas sin precio" onCerrar={onCerrar}>
      <div className={t.cuerpoDialogo}>
        <CampoLugar etiqueta="Desde" valor={origen} onCambiar={setOrigen} />
        <p className={t.ayuda}>Deja vacía una comuna para seguir cobrándola con las reglas. Los precios valen en los dos sentidos.</p>
        <div className={t.grilla}>
          {codigos.map((codigo) => (
            <CampoMonto
              key={codigo}
              etiqueta={`Hasta ${nombre(codigo)}`}
              valor={montos[codigo] ?? null}
              placeholder="Sin precio"
              onCambiar={(v) => setMontos((m) => ({ ...m, [codigo]: v }))}
            />
          ))}
        </div>
        {error && <Aviso tipo="error">{error}</Aviso>}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={onCerrar}>
          Cancelar
        </Boton>
        <Boton onClick={() => void agregar()} cargando={guardando}>
          Agregar {listos.length || ''} {listos.length === 1 ? 'ruta' : 'rutas'}
        </Boton>
      </div>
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
              Agregar {informe.validas} precios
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
  const zonas = useLista('zonas');
  const categorias = useCategorias();
  const resumen = useResumen();
  const revision = useRevision(true);
  const borrador = useEditarBorrador();
  const borrar = useBorrar('precios-fijos');
  const exportar = useExportarExcel('precios-fijos');
  const { guardar: autoguardar } = useAutoguardado();
  const [busqueda, setBusqueda] = useState('');
  const [categoria, setCategoria] = useState('');
  const [dialogo, setDialogo] = useState<'importar' | 'ajustar' | 'sin-precio' | null>(null);
  const [editando, setEditando] = useState<PrecioFijo | 'nueva' | null>(null);
  const [porBorrar, setPorBorrar] = useState<PrecioFijo | null>(null);
  const [prueba, setPrueba] = useState<Prueba | null>(null);

  const nombresCategoria = useMemo(() => new Map((categorias.data ?? []).map((c) => [c.id, c.nombre])), [categorias.data]);
  const nombresZonas = useMemo(() => new Map((zonas.data ?? []).map((z) => [z.id, z.nombre])), [zonas.data]);
  const usarPreciosFijos = resumen.data?.borrador?.usar_precios_fijos ?? true;
  const sinPrecio = (revision.data?.avisos ?? []).find((a) => a.donde === 'Precios por ruta' && a.comunas?.length && !a.aceptado);

  const filtrados = useMemo(() => {
    const termino = normalizarTexto(busqueda.trim());
    return (lista.data ?? []).filter((p) => {
      if (categoria === 'todos' && p.categoria !== null && p.categoria !== undefined) return false;
      if (categoria && categoria !== 'todos' && String(p.categoria) !== categoria) return false;
      return !termino || normalizarTexto(`${p.origen_nombre} ${p.destino_nombre}`).includes(termino);
    });
  }, [lista.data, busqueda, categoria]);

  const opcionesExcel = [
    { texto: 'Importar desde Excel', onSeleccionar: () => setDialogo('importar') },
    { texto: 'Descargar Excel', onSeleccionar: () => exportar.mutate(), deshabilitada: !lista.data?.length },
    { texto: 'Ajustar todos…', onSeleccionar: () => setDialogo('ajustar'), deshabilitada: !lista.data?.length },
  ];

  return (
    <div className={t.conLateral}>
      <div className={t.columna}>
        <div className={t.grupoInterruptor}>
          <Interruptor
            etiqueta="Usar precios por ruta"
            etiquetaVisible
            activo={usarPreciosFijos}
            disabled={borrador.isPending}
            onCambiar={(activo) => void autoguardar(() => borrador.mutateAsync({ usar_precios_fijos: activo }))}
          />
          <p className={t.ayuda}>Si los apagas, todos los viajes se calculan con las reglas.</p>
        </div>
        {sinPrecio && (
          <details className={t.avisosBorrador}>
            <summary>
              {sinPrecio.comunas!.length} {sinPrecio.comunas!.length === 1 ? 'comuna' : 'comunas'} sin precio · Ver
            </summary>
            <p>{sinPrecio.mensaje}</p>
            <Boton variante="secundario" onClick={() => setDialogo('sin-precio')}>
              Agregar estas rutas
            </Boton>
          </details>
        )}
        <div className={t.barraRutas}>
          <div className={t.filtrosRutas}>
            <Campo etiqueta="Buscar comuna o zona">
              {(control) => <input {...control} type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />}
            </Campo>
            <Campo etiqueta="Vehículo">
              {(control) => (
                <select {...control} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                  <option value="">Todos</option>
                  <option value="todos">Sin vehículo específico</option>
                  {(categorias.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
          </div>
          <div className={t.accionesBarra}>
            <MenuAcciones etiqueta="Excel y ajustes" texto="Excel y ajustes" opciones={opcionesExcel} />
            <Boton onClick={() => setEditando('nueva')}>
              <Icono nombre="mas" /> Agregar precio
            </Boton>
          </div>
        </div>
        {exportar.isError && <Aviso tipo="error">{mensajeDeError(exportar.error)}</Aviso>}
        {borrar.isError && <Aviso tipo="error">{mensajeDeError(borrar.error)}</Aviso>}

        {lista.isPending ? (
          <Esqueleto etiqueta="Cargando precios por ruta" columnas={6} />
        ) : lista.isError ? (
          <Aviso tipo="error">{mensajeDeError(lista.error, 'los precios por ruta')}</Aviso>
        ) : !lista.data.length ? (
          <div className={panel.vacio}>
            <p>Aún no hay precios por ruta. Agrega el primero o impórtalos desde Excel.</p>
          </div>
        ) : !filtrados.length ? (
          <div className={panel.vacio}>
            <p>Ningún precio aplica a la búsqueda.</p>
          </div>
        ) : (
          <div className={t.contenedorTabla}>
            <table className={panel.tabla} aria-label="Precios por ruta">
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
                    <Celda titulo="Desde">{p.origen_nombre}</Celda>
                    <Celda titulo="Hasta">{p.destino_nombre}</Celda>
                    <Celda titulo="Precio">
                      <CeldaPrecio key={`${p.id}-${p.precio}`} precio={p} />
                    </Celda>
                    <Celda titulo="Sentido">{p.ambos_sentidos ? 'Ida y vuelta' : 'Solo ida'}</Celda>
                    <Celda titulo="Vehículo">{p.categoria ? (nombresCategoria.get(p.categoria) ?? '—') : 'Todos'}</Celda>
                    <Celda titulo="Acciones">
                      <div className={t.accionesFila}>
                        <Boton variante="secundario" onClick={() => setEditando(p)} aria-label={`Editar el precio de ${p.origen_nombre} a ${p.destino_nombre}`}>
                          Editar
                        </Boton>
                        <MenuAcciones
                          etiqueta={`Más acciones de ${p.origen_nombre} a ${p.destino_nombre}`}
                          opciones={[
                            { texto: 'Probar este viaje', onSeleccionar: () => setPrueba(viajeDeRuta(p, nombresZonas, Date.now())) },
                            { texto: 'Quitar…', onSeleccionar: () => setPorBorrar(p), peligro: true },
                          ]}
                        />
                      </div>
                    </Celda>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className={t.columna}>
        <aside className={t.lateral} aria-labelledby="como-se-calcula">
          <h2 id="como-se-calcula">Cómo se calcula cada viaje</h2>
          <ol>
            <li>Una regla que tiene prioridad sobre los precios por ruta, si aplica.</li>
            <li>El precio por ruta: primero el del vehículo pedido, la comuna antes que la zona.</li>
            <li>La primera regla que aplique, en el orden de la lista.</li>
            <li>La regla general.</li>
          </ol>
          <p className={t.ayuda}>Después se aplican mínimo y máximo, descuento, recargos, redondeo hacia arriba y peajes.</p>
        </aside>
        <Simulador prueba={prueba} />
      </div>

      <DialogoRuta ruta={editando} onCerrar={() => setEditando(null)} />
      <DialogoImportar abierto={dialogo === 'importar'} onCerrar={() => setDialogo(null)} />
      <DialogoAjustar abierto={dialogo === 'ajustar'} onCerrar={() => setDialogo(null)} precios={lista.data ?? []} />
      <DialogoComunasSinPrecio
        key={sinPrecio?.clave ?? 'sin'}
        abierto={dialogo === 'sin-precio'}
        codigos={sinPrecio?.comunas ?? []}
        onCerrar={() => setDialogo(null)}
      />
      <Dialogo abierto={porBorrar !== null} titulo="Quitar precio por ruta" onCerrar={() => setPorBorrar(null)}>
        <div className={t.cuerpoDialogo}>
          <p>
            ¿Quitar el precio de {porBorrar?.origen_nombre} a {porBorrar?.destino_nombre} ({pesos(porBorrar?.precio)}) del borrador?
          </p>
          <p>Se usa en los viajes de esa ruta{porBorrar?.ambos_sentidos ? ', en los dos sentidos' : ''}: pasarán a calcularse con las reglas.</p>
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
