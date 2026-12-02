/**
 * CC-28 (HU-84, pulido): «Editar regla» (página propia). A la derecha, «Así queda»: la regla en una frase y un
 * ejemplo en pesos calculado con el motor. Al agregar una, se puede partir de una plantilla.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Casilla } from '../diseno/Campo';
import { Icono } from '../diseno/Icono';
import { enfocarPrimerError } from '../diseno/enfocarError';
import { Esqueleto } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import { useMutation } from '@tanstack/react-query';
import { resultado } from '../api/resultado';
import { useApi } from '../sesion/SesionProvider';
import { useCategorias, useComunas, useGuardar, useLista, useRevision, type Condicion, type Formula, type Regla } from './api';
import { EditorCondiciones } from './EditorCondiciones';
import { erroresDeCampos } from './errores';
import { cobraEnTexto, condicionEnTexto, FORMULAS, pesos, type Nombres } from './textos';
import t from './tarifas.module.css';

type Texto = Record<string, string>;
interface Tramo {
  desde_km: string;
  hasta_km: string;
  por_km: string;
}
interface Ruta {
  origen: string;
  destino: string;
  precio: string;
}

const CAMPOS_FORMULA: Partial<Record<Formula, { clave: string; etiqueta: string }[]>> = {
  FIJO: [{ clave: 'precio', etiqueta: 'Precio' }],
  KM: [
    { clave: 'banderazo', etiqueta: 'Banderazo' },
    { clave: 'por_km', etiqueta: 'Por km' },
  ],
  TIEMPO: [
    { clave: 'banderazo', etiqueta: 'Banderazo' },
    { clave: 'por_minuto', etiqueta: 'Por minuto' },
  ],
  KM_TIEMPO: [
    { clave: 'banderazo', etiqueta: 'Banderazo' },
    { clave: 'por_km', etiqueta: 'Por km' },
    { clave: 'por_minuto', etiqueta: 'Por minuto' },
  ],
  TRAMOS: [{ clave: 'banderazo', etiqueta: 'Banderazo (opcional)' }],
  HEREDADA: [{ clave: 'porcentaje', etiqueta: 'Porcentaje (por ejemplo 20 o -10)' }],
  POR_HORA: [
    { clave: 'por_hora', etiqueta: 'Por hora' },
    { clave: 'minimo_horas', etiqueta: 'Mínimo de horas' },
    { clave: 'fraccion_min', etiqueta: 'Fracción (minutos)' },
  ],
};

const CAMPOS = [
  'nombre',
  'nombre_publico',
  'condiciones',
  'formula',
  'parametros',
  'minimo',
  'maximo',
  'redondeo',
  'vigente_desde',
  'vigente_hasta',
  'descuento_valor',
  'recargos',
];

const entero = (texto: string) => (texto.trim() === '' ? null : Number(texto.replace(/[$.\s]/g, '')));
const texto = (valor: unknown) => (valor === null || valor === undefined ? '' : String(valor));
/** «z:Aeropuerto» o «c:13123» → `{zona}` o `{comuna}` (formato de la API para la tabla de rutas). */
const lugar = (v: string) => (v.startsWith('z:') ? { zona: v.slice(2) } : { comuna: v.slice(2) });
const deLugar = (l: unknown) => {
  const o = (l ?? {}) as { zona?: string; comuna?: string };
  return o.zona ? `z:${o.zona}` : o.comuna ? `c:${o.comuna}` : '';
};

interface Plantilla {
  nombre: string;
  texto: string;
  condiciones: Condicion[];
  formula: Formula;
  parametros: Record<string, number>;
}

/** Puntos de partida al agregar una regla: valores de ejemplo, todos editables. */
function plantillas(categoria?: number): Plantilla[] {
  return [
    {
      nombre: 'Nocturno',
      texto: 'De 22:00 a 06:00, por km y minuto',
      condiciones: [{ dato: 'horario', operador: 'entre', valor: ['22:00', '06:00'] }],
      formula: 'KM_TIEMPO',
      parametros: { banderazo: 2000, por_km: 900, por_minuto: 180 },
    },
    {
      nombre: 'Fin de semana',
      texto: 'Sábado y domingo, 10 % más',
      condiciones: [{ dato: 'dia_semana', operador: 'en', valor: [5, 6] }],
      formula: 'HEREDADA',
      parametros: { porcentaje: 10 },
    },
    {
      nombre: 'Convenio con descuento',
      texto: 'Viajes de convenio, 10 % menos',
      condiciones: [{ dato: 'convenio', operador: 'existe', valor: true }],
      formula: 'HEREDADA',
      parametros: { porcentaje: -10 },
    },
    {
      nombre: 'Van',
      texto: 'Vehículo grande, 30 % más',
      condiciones: categoria ? [{ dato: 'categoria', operador: 'es', valor: categoria }] : [{ dato: 'pasajeros', operador: 'mayor', valor: 4 }],
      formula: 'HEREDADA',
      parametros: { porcentaje: 30 },
    },
    {
      nombre: 'Por hora',
      texto: 'Reservas por hora (llegan en la versión 1.1)',
      condiciones: [],
      formula: 'POR_HORA',
      parametros: { por_hora: 18000, minimo_horas: 2, fraccion_min: 30 },
    },
  ];
}

/** «Así queda»: el ejemplo en pesos lo calcula el motor (sin guardar), con un viaje de 15 km y 25 minutos. */
function useEjemploDelMotor(borrador: { formula: Formula; parametros: Record<string, unknown>; minimo: number | null; maximo: number | null; redondeo: number | null }, descuento: { tipo: string; valor: number | null }) {
  const api = useApi();
  const calcular = useMutation({
    mutationFn: (cuerpo: object) => resultado(api.POST('/api/tarifas/reglas/ejemplo/', { body: cuerpo as never })),
  });
  const clave = JSON.stringify([borrador, descuento]);
  const aislada = borrador.formula !== 'HEREDADA' && borrador.formula !== 'TABLA';
  const { mutate } = calcular;
  useEffect(() => {
    if (!aislada) return;
    const espera = setTimeout(() => {
      mutate({
        ...borrador,
        descuento_tipo: descuento.tipo || null,
        descuento_valor: descuento.tipo ? descuento.valor : null,
      });
    }, 400);
    return () => clearTimeout(espera);
    // La clave resume borrador y descuento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, aislada, mutate]);
  return aislada ? calcular.data : undefined;
}

function Formulario({ regla }: { regla?: Regla }) {
  const navegar = useNavigate();
  const guardar = useGuardar('reglas');
  const recargos = useLista('recargos');
  const zonas = useLista('zonas');
  const comunas = useComunas();
  const categorias = useCategorias();
  const revision = useRevision(Boolean(regla));
  const formulario = useRef<HTMLFormElement>(null);
  const general = regla?.es_general ?? false;
  const p = (regla?.parametros ?? {}) as Record<string, unknown>;

  const [nombre, setNombre] = useState(regla?.nombre ?? '');
  const [nombrePublico, setNombrePublico] = useState(regla?.nombre_publico ?? '');
  const [condiciones, setCondiciones] = useState<Condicion[]>((regla?.condiciones as Condicion[] | undefined) ?? []);
  const [pasaSobre, setPasaSobre] = useState(regla?.pasa_sobre_precios_fijos ?? false);
  const [formula, setFormula] = useState<Formula>(regla?.formula ?? 'KM_TIEMPO');
  const [parametros, setParametros] = useState<Texto>(() =>
    Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, String(v)])),
  );
  const [tramos, setTramos] = useState<Tramo[]>(() =>
    ((p.tramos as Record<string, unknown>[] | undefined) ?? [{ desde_km: 0, hasta_km: null, por_km: '' }]).map((x) => ({
      desde_km: texto(x.desde_km),
      hasta_km: texto(x.hasta_km),
      por_km: texto(x.por_km),
    })),
  );
  const [rutas, setRutas] = useState<Ruta[]>(() =>
    ((p.filas as Record<string, unknown>[] | undefined) ?? []).map((f) => ({ origen: deLugar(f.origen), destino: deLugar(f.destino), precio: texto(f.precio) })),
  );
  const [sinRuta, setSinRuta] = useState(texto(p.sin_ruta) || 'GENERAL');
  const [minimo, setMinimo] = useState(texto(regla?.minimo));
  const [maximo, setMaximo] = useState(texto(regla?.maximo));
  const [redondeo, setRedondeo] = useState(texto(regla?.redondeo));
  // La vigencia de una regla son fechas (días completos), no horas.
  const [desde, setDesde] = useState(regla?.vigente_desde ?? '');
  const [hasta, setHasta] = useState(regla?.vigente_hasta ?? '');
  const [descuentoTipo, setDescuentoTipo] = useState(regla?.descuento_tipo ?? '');
  const [descuentoValor, setDescuentoValor] = useState(texto(regla?.descuento_valor));
  const [conRecargos, setConRecargos] = useState<number[]>(regla?.recargos ?? []);
  const [errores, setErrores] = useState<Texto>({});
  const [generales, setGenerales] = useState<string[]>([]);

  function usarPlantilla(plantilla: Plantilla) {
    setNombre(plantilla.nombre);
    setCondiciones(plantilla.condiciones);
    setFormula(plantilla.formula);
    setParametros(Object.fromEntries(Object.entries(plantilla.parametros).map(([k, v]) => [k, String(v)])));
  }

  const nombres: Nombres = useMemo(
    () => ({
      comunas: new Map((comunas.data ?? []).map((c) => [c.codigo, c.nombre])),
      categorias: new Map((categorias.data ?? []).map((c) => [c.id, c.nombre])),
    }),
    [comunas.data, categorias.data],
  );

  function armarParametros(): Record<string, unknown> {
    const resultado: Record<string, unknown> = {};
    for (const { clave } of CAMPOS_FORMULA[formula] ?? []) {
      const valor = entero(parametros[clave] ?? '');
      if (valor !== null) resultado[clave] = valor;
    }
    if (formula === 'TRAMOS') {
      resultado.tramos = tramos.map((x) => ({ desde_km: entero(x.desde_km), hasta_km: entero(x.hasta_km), por_km: entero(x.por_km) }));
    }
    if (formula === 'TABLA') {
      resultado.sin_ruta = sinRuta;
      resultado.filas = rutas.map((r) => ({ origen: lugar(r.origen), destino: lugar(r.destino), precio: entero(r.precio) }));
    }
    return resultado;
  }

  const borrador = {
    formula,
    parametros: armarParametros(),
    minimo: entero(minimo),
    maximo: entero(maximo),
    redondeo: entero(redondeo),
  };

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Texto = {};
    if (!general && !nombre.trim()) locales.nombre = 'Indica el nombre.';
    const vigenteDesde = desde || null;
    const vigenteHasta = hasta || null;
    if (vigenteDesde && vigenteHasta && vigenteHasta < vigenteDesde) locales.vigente_hasta = '«Hasta» no puede ser antes de «desde».';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return enfocarPrimerError(formulario.current);
    guardar.mutate(
      {
        ...(regla ? { id: regla.id } : {}),
        ...(general ? {} : { nombre: nombre.trim(), condiciones, pasa_sobre_precios_fijos: pasaSobre, vigente_desde: vigenteDesde, vigente_hasta: vigenteHasta }),
        nombre_publico: nombrePublico.trim(),
        ...borrador,
        descuento_tipo: descuentoTipo ? (descuentoTipo as Regla['descuento_tipo']) : null,
        descuento_valor: descuentoTipo ? entero(descuentoValor) : null,
        recargos: conRecargos,
      } as Partial<Regla> & { id?: number },
      {
        onSuccess: () => void navegar('/tarifas?pestana=reglas'),
        onError: (error) => {
          const r = erroresDeCampos(error, CAMPOS);
          setErrores(r.campos);
          setGenerales(r.generales);
          enfocarPrimerError(formulario.current);
        },
      },
    );
  }

  const ejemplo = useEjemploDelMotor(borrador, { tipo: descuentoTipo, valor: entero(descuentoValor) });
  const opcionesLugar = (
    <>
      <option value="">Elige…</option>
      <optgroup label="Zonas">
        {(zonas.data ?? []).map((z) => (
          <option key={z.id} value={`z:${z.nombre}`}>
            {z.nombre}
          </option>
        ))}
      </optgroup>
      <optgroup label="Comunas">
        {(comunas.data ?? []).map((c) => (
          <option key={c.codigo} value={`c:${c.codigo}`}>
            {c.nombre}
          </option>
        ))}
      </optgroup>
    </>
  );
  const avisosRegla = (revision.data?.avisos ?? []).filter((a) => regla && a.donde === `Regla «${regla.nombre}»`);

  return (
    <div className={t.conLateral}>
      <form ref={formulario} onSubmit={enviar} noValidate className={t.columna}>
        {!regla && (
          <section className={t.seccion} aria-labelledby="plantillas-titulo">
            <h2 id="plantillas-titulo" className={t.tituloSeccion}>
              Partir de una plantilla
            </h2>
            <div className={t.plantillas}>
              {plantillas(categorias.data?.[0]?.id).map((p) => (
                <button key={p.nombre} type="button" className={t.botonPlantilla} onClick={() => usarPlantilla(p)}>
                  <strong>{p.nombre}</strong>
                  <span>{p.texto}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        <fieldset className={t.seccion}>
          <legend>1. Nombre</legend>
          <div className={t.grilla}>
            {!general && (
              <Campo etiqueta="Nombre interno" error={errores.nombre}>
                {(control) => <input {...control} maxLength={80} value={nombre} onChange={(e) => setNombre(e.target.value)} />}
              </Campo>
            )}
            <Campo etiqueta="Nombre que ve el pasajero" error={errores.nombre_publico} ayuda="Opcional. Si lo dejas vacío, se usa el interno.">
              {(control) => <input {...control} maxLength={80} value={nombrePublico} onChange={(e) => setNombrePublico(e.target.value)} />}
            </Campo>
          </div>
        </fieldset>

        {!general && (
          <fieldset className={t.seccion}>
            <legend>2. Cuándo se usa</legend>
            <EditorCondiciones condiciones={condiciones} onCambiar={setCondiciones} error={errores.condiciones} />
            <Casilla checked={pasaSobre} onChange={(e) => setPasaSobre(e.target.checked)}>
              Tiene prioridad sobre los precios por ruta
            </Casilla>
          </fieldset>
        )}

        <fieldset className={t.seccion}>
          <legend>{general ? '2' : '3'}. Cómo se cobra</legend>
          <Campo etiqueta="Fórmula" error={errores.formula} ayuda={FORMULAS.find((f) => f.valor === formula)?.ayuda}>
            {(control) => (
              <select {...control} value={formula} onChange={(e) => setFormula(e.target.value as Formula)}>
                {FORMULAS.filter((f) => !general || f.valor !== 'HEREDADA').map((f) => (
                  <option key={f.valor} value={f.valor}>
                    {f.texto}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          <div className={t.grilla}>
            {(CAMPOS_FORMULA[formula] ?? []).map(({ clave, etiqueta }) => (
              <Campo key={clave} etiqueta={etiqueta}>
                {(control) => (
                  <input
                    {...control}
                    inputMode="numeric"
                    value={parametros[clave] ?? ''}
                    onChange={(e) => setParametros({ ...parametros, [clave]: e.target.value })}
                  />
                )}
              </Campo>
            ))}
          </div>
          {formula === 'TRAMOS' &&
            tramos.map((tramo, i) => (
              <div key={i} className={t.condicion} role="group" aria-label={`Tramo ${i + 1}`}>
                <Campo etiqueta="Desde km">
                  {(control) => <input {...control} inputMode="numeric" value={tramo.desde_km} onChange={(e) => setTramos(tramos.map((x, j) => (j === i ? { ...x, desde_km: e.target.value } : x)))} />}
                </Campo>
                <Campo etiqueta="Hasta km" ayuda={i === tramos.length - 1 ? 'Vacío = sin límite' : undefined}>
                  {(control) => <input {...control} inputMode="numeric" value={tramo.hasta_km} onChange={(e) => setTramos(tramos.map((x, j) => (j === i ? { ...x, hasta_km: e.target.value } : x)))} />}
                </Campo>
                <Campo etiqueta="Por km">
                  {(control) => <input {...control} inputMode="numeric" value={tramo.por_km} onChange={(e) => setTramos(tramos.map((x, j) => (j === i ? { ...x, por_km: e.target.value } : x)))} />}
                </Campo>
                <button type="button" className={t.botonIcono} aria-label={`Quitar el tramo ${i + 1}`} onClick={() => setTramos(tramos.filter((_, j) => j !== i))}>
                  <Icono nombre="basurero" />
                </button>
              </div>
            ))}
          {formula === 'TRAMOS' && (
            <div>
              <Boton variante="secundario" onClick={() => setTramos([...tramos, { desde_km: tramos.at(-1)?.hasta_km ?? '0', hasta_km: '', por_km: '' }])}>
                <Icono nombre="mas" /> Agregar tramo
              </Boton>
            </div>
          )}
          {formula === 'TABLA' && (
            <>
              {rutas.map((ruta, i) => (
                <div key={i} className={t.condicion} role="group" aria-label={`Ruta ${i + 1}`}>
                  <Campo etiqueta="Desde">
                    {(control) => (
                      <select {...control} value={ruta.origen} onChange={(e) => setRutas(rutas.map((x, j) => (j === i ? { ...x, origen: e.target.value } : x)))}>
                        {opcionesLugar}
                      </select>
                    )}
                  </Campo>
                  <Campo etiqueta="Hasta">
                    {(control) => (
                      <select {...control} value={ruta.destino} onChange={(e) => setRutas(rutas.map((x, j) => (j === i ? { ...x, destino: e.target.value } : x)))}>
                        {opcionesLugar}
                      </select>
                    )}
                  </Campo>
                  <Campo etiqueta="Precio">
                    {(control) => <input {...control} inputMode="numeric" value={ruta.precio} onChange={(e) => setRutas(rutas.map((x, j) => (j === i ? { ...x, precio: e.target.value } : x)))} />}
                  </Campo>
                  <button type="button" className={t.botonIcono} aria-label={`Quitar la ruta ${i + 1}`} onClick={() => setRutas(rutas.filter((_, j) => j !== i))}>
                    <Icono nombre="basurero" />
                  </button>
                </div>
              ))}
              <div>
                <Boton variante="secundario" onClick={() => setRutas([...rutas, { origen: '', destino: '', precio: '' }])}>
                  <Icono nombre="mas" /> Agregar ruta
                </Boton>
              </div>
              <Campo etiqueta="Si la ruta no está en la tabla">
                {(control) => (
                  <select {...control} value={sinRuta} onChange={(e) => setSinRuta(e.target.value)}>
                    <option value="GENERAL">Seguir con las demás reglas</option>
                    <option value="RECHAZAR">Dejar el precio por calcular</option>
                  </select>
                )}
              </Campo>
            </>
          )}
          {errores.parametros && (
            <p className={t.errores} role="alert" tabIndex={-1}>
              {errores.parametros}
            </p>
          )}
        </fieldset>

        <fieldset className={t.seccion}>
          <legend>{general ? '3' : '4'}. Límites, recargos y vigencia</legend>
          <div className={t.grilla}>
            <Campo etiqueta="Mínimo" error={errores.minimo}>
              {(control) => <input {...control} inputMode="numeric" placeholder="Sin mínimo" value={minimo} onChange={(e) => setMinimo(e.target.value)} />}
            </Campo>
            <Campo etiqueta="Máximo" error={errores.maximo}>
              {(control) => <input {...control} inputMode="numeric" placeholder="Sin máximo" value={maximo} onChange={(e) => setMaximo(e.target.value)} />}
            </Campo>
            <Campo etiqueta="Redondear hacia arriba a" error={errores.redondeo} ayuda="Vacío: el de la configuración de cobro.">
              {(control) => <input {...control} inputMode="numeric" placeholder="Usa el general" value={redondeo} onChange={(e) => setRedondeo(e.target.value)} />}
            </Campo>
          </div>
          <div className={t.grilla}>
            <Campo etiqueta="Descuento">
              {(control) => (
                <select {...control} value={descuentoTipo} onChange={(e) => setDescuentoTipo(e.target.value as typeof descuentoTipo)}>
                  <option value="">Sin descuento</option>
                  <option value="PORCENTAJE">Porcentaje</option>
                  <option value="MONTO">Monto</option>
                </select>
              )}
            </Campo>
            {descuentoTipo && (
              <Campo etiqueta={descuentoTipo === 'PORCENTAJE' ? 'Porcentaje de descuento' : 'Monto de descuento'} error={errores.descuento_valor}>
                {(control) => <input {...control} inputMode="numeric" value={descuentoValor} onChange={(e) => setDescuentoValor(e.target.value)} />}
              </Campo>
            )}
          </div>
          {!general && (
            <div className={t.grilla}>
              <Campo etiqueta="Rige desde (opcional)" error={errores.vigente_desde}>
                {(control) => <input {...control} type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />}
              </Campo>
              <Campo etiqueta="Rige hasta (opcional)" error={errores.vigente_hasta} ayuda="Incluye ese día.">
                {(control) => <input {...control} type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />}
              </Campo>
            </div>
          )}
          {(recargos.data ?? []).length > 0 && (
            <fieldset className={t.seccion}>
              <legend>Recargos que suma (si la elige, solo estos)</legend>
              <div className={t.opciones}>
                {recargos.data!.map((r) => (
                  <label key={r.id} className={t.opcion}>
                    <input
                      type="checkbox"
                      checked={conRecargos.includes(r.id)}
                      onChange={(e) => setConRecargos(e.target.checked ? [...conRecargos, r.id] : conRecargos.filter((x) => x !== r.id))}
                    />
                    {r.nombre}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </fieldset>

        {generales.length > 0 && <Aviso tipo="error">{generales.join(' ')}</Aviso>}
        <div className={`${t.pie} ${t.barraFija}`}>
          <Link className={panel.botonSecundario} to="/tarifas?pestana=reglas">
            Cancelar
          </Link>
          <Boton type="submit" cargando={guardar.isPending}>
            Guardar
          </Boton>
        </div>
      </form>

      <aside className={t.lateral} aria-labelledby="asi-queda">
        <h2 id="asi-queda">Así queda</h2>
        <p className={t.frase}>
          {general ? 'Cuando ninguna otra regla aplica' : condiciones.length ? `Cuando se cumple «${condiciones.map((c) => condicionEnTexto(c, nombres)).join('» y «')}»` : 'En todos los viajes'}
          {!general && pasaSobre ? ', aunque haya precio por ruta' : ''}, cobra <strong>{cobraEnTexto(borrador)}</strong>.
        </p>
        {formula === 'HEREDADA' || formula === 'TABLA' ? (
          <p className={t.ayuda}>El monto depende de las otras reglas o de la ruta: pruébalo en «Prueba un viaje» de la pestaña Reglas.</p>
        ) : ejemplo?.total != null ? (
          <p className={t.ejemploMotor}>
            Ejemplo: un viaje de {String(ejemplo.km).replace('.0', '')} km y {ejemplo.minutos} minutos
            {formula === 'POR_HORA' ? ` (${String(ejemplo.horas).replace('.0', '')} horas)` : ''} cuesta <strong>{pesos(ejemplo.total)}</strong> antes de recargos.
          </p>
        ) : (
          <p className={t.ayuda}>Completa los montos para ver un ejemplo en pesos.</p>
        )}
        <p className={t.ayuda}>El pasajero lo ve como «{nombrePublico.trim() || nombre.trim() || 'Tarifa'}».</p>
        {avisosRegla.length > 0 && (
          <>
            <h3>Revisión</h3>
            <ul className={t.mensajes}>
              {avisosRegla.map((a) => (
                <li key={a.mensaje}>{a.mensaje}</li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}

export function EditarRegla() {
  const { id } = useParams();
  const lista = useLista('reglas');
  const nueva = id === undefined || id === 'nueva';
  const regla = nueva ? undefined : lista.data?.find((r) => r.id === Number(id));
  const titulo = nueva ? 'Nueva regla' : regla?.es_general ? 'Regla general' : `Editar «${regla?.nombre ?? ''}»`;

  return (
    <section>
      <nav aria-label="Ruta de migas">
        <ol className={t.migas}>
          <li>
            <Link to="/tarifas">Tarifas</Link>
          </li>
          <li>
            <Link to="/tarifas?pestana=reglas">Reglas</Link>
          </li>
          <li aria-current="page">{nueva ? 'Nueva regla' : (regla?.nombre ?? 'Regla')}</li>
        </ol>
      </nav>
      <div className={t.encabezado}>
        <div className={t.tituloBloque}>
          <h1>{titulo}</h1>
          <p className={t.subtitulo}>Los cambios quedan en el borrador hasta que publiques la tarifa.</p>
        </div>
      </div>
      {!nueva && lista.isPending ? (
        <Esqueleto etiqueta="Cargando la regla" columnas={1} />
      ) : !nueva && !regla ? (
        <div className={panel.vacio}>
          <p>No existe esa regla en la tarifa.</p>
          <Link className={panel.botonSecundario} to="/tarifas?pestana=reglas">
            Volver a las reglas
          </Link>
        </div>
      ) : (
        <Formulario key={regla?.id ?? 'nueva'} regla={regla} />
      )}
    </section>
  );
}
