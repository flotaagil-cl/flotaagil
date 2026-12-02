/** CC-28 (HU-84): pestaña «Peajes». Modo, pórticos con tramos y franjas (estimados), quién los paga y el reembolso. */

import { useMemo, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { CampoMonto } from '../diseno/CampoMonto';
import { Casilla } from '../diseno/Campo';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Segmentado } from '../diseno/Segmentado';
import { Celda } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import {
  useBorrar,
  useExportarExcel,
  useGuardar,
  useGuardarPoliticaPeajes,
  useImportarExcel,
  useLista,
  usePoliticaPeajes,
  type FranjaPeaje,
  type InformeExcel,
  type PoliticaPeajes,
  type Portico,
} from './api';
import { useAutoguardado } from './autoguardado';
import { DialogoQuitar } from './DialogoQuitar';
import { erroresDeCampos, mensajeDeError } from './errores';
import { DIAS, DIAS_CORTOS, leerMonto, pesos } from './textos';
import t from './tarifas.module.css';

const MODOS: { valor: NonNullable<PoliticaPeajes['modo']>; titulo: string; texto: string }[] = [
  { valor: 'INCLUIDOS', titulo: 'Incluidos en el precio', texto: 'No se cobran aparte.' },
  { valor: 'ESTIMADOS', titulo: 'Estimados según la ruta', texto: 'Se suman los pórticos del tramo, según el horario.' },
  { valor: 'COSTO_REAL', titulo: 'Costo real', texto: 'El conductor ingresa lo que pagó.' },
  { valor: 'FIJO', titulo: 'Monto fijo por viaje', texto: 'Un monto cuando el viaje usa autopista.' },
];

function FilaPortico({ portico }: { portico: Portico }) {
  const guardar = useGuardar('porticos');
  const borrar = useBorrar('porticos');
  const tramos = useLista('tramos-peaje');
  const zonas = useLista('zonas');
  const [quitando, setQuitando] = useState(false);
  const nombreZona = new Map((zonas.data ?? []).map((z) => [z.id, z.nombre]));
  const usos = (tramos.data ?? []).filter((tr) => tr.porticos.includes(portico.id)).map((tr) => `${nombreZona.get(tr.zona_a)} ↔ ${nombreZona.get(tr.zona_b)}`);
  const [valores, setValores] = useState({
    valor_normal: String(portico.valor_normal),
    valor_punta: String(portico.valor_punta),
    valor_saturacion: String(portico.valor_saturacion),
  });
  const [error, setError] = useState<string>();

  function guardarCampo(campo: keyof typeof valores) {
    const monto = leerMonto(valores[campo]);
    if (monto === null) return setError('Indica montos enteros.');
    setError(undefined);
    if (monto !== portico[campo]) guardar.mutate({ id: portico.id, [campo]: monto }, { onError: (e) => setError(mensajeDeError(e)) });
  }

  const columnas = [
    ['valor_normal', 'Normal'],
    ['valor_punta', 'Punta'],
    ['valor_saturacion', 'Saturación'],
  ] as const;
  return (
    <tr data-error={error ? 'true' : undefined}>
      <Celda titulo="Pórtico">
        {portico.nombre}
        {error && (
          <span className={panel.secundario} role="alert">
            {error}
          </span>
        )}
      </Celda>
      {columnas.map(([campo, nombre]) => (
        <Celda key={campo} titulo={nombre}>
          <input
            className={t.precio}
            aria-label={`${nombre} de ${portico.nombre}`}
            inputMode="numeric"
            value={valores[campo]}
            onChange={(e) => setValores({ ...valores, [campo]: e.target.value })}
            onBlur={() => guardarCampo(campo)}
          />
        </Celda>
      ))}
      <Celda titulo="Acciones">
        <button type="button" className={t.botonIcono} aria-label={`Quitar ${portico.nombre}`} onClick={() => setQuitando(true)}>
          <Icono nombre="basurero" />
        </button>
        <DialogoQuitar
          que={quitando ? `el pórtico «${portico.nombre}»` : null}
          usos={usos.length ? `Lo cruzan ${usos.length === 1 ? 'el tramo' : 'los tramos'} ${usos.join(', ')}: dejarán de sumarlo.` : 'Ningún tramo lo cruza.'}
          cargando={borrar.isPending}
          error={borrar.error}
          onCerrar={() => setQuitando(false)}
          onConfirmar={() => borrar.mutate(portico.id, { onSuccess: () => setQuitando(false) })}
        />
      </Celda>
    </tr>
  );
}

function Porticos() {
  const porticos = useLista('porticos');
  const guardar = useGuardar('porticos');
  const exportar = useExportarExcel('porticos');
  const [nombre, setNombre] = useState('');
  const [error, setError] = useState<string>();
  const [importando, setImportando] = useState(false);

  function agregar(evento: FormEvent) {
    evento.preventDefault();
    if (!nombre.trim()) return setError('Indica el nombre del pórtico.');
    setError(undefined);
    guardar.mutate(
      { nombre: nombre.trim(), valor_normal: 0, valor_punta: 0, valor_saturacion: 0 },
      { onSuccess: () => setNombre(''), onError: (e) => setError(erroresDeCampos(e, ['nombre']).campos.nombre ?? mensajeDeError(e)) },
    );
  }

  return (
    <section className={t.seccion} aria-labelledby="porticos-titulo">
      <h2 id="porticos-titulo">Pórticos</h2>
      <p className={t.ayuda}>Un pórtico es un punto de cobro de una autopista (el TAG), con su valor en horario normal, punta y saturación.</p>
      <div className={t.barra}>
        <form onSubmit={agregar} className={t.barra} noValidate>
          <Campo etiqueta="Nuevo pórtico" error={error}>
            {(control) => <input {...control} maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} />}
          </Campo>
          <Boton type="submit" variante="secundario" cargando={guardar.isPending}>
            <Icono nombre="mas" /> Agregar
          </Boton>
        </form>
        <Boton variante="secundario" onClick={() => setImportando(true)}>
          <Icono nombre="subir" /> Importar desde Excel
        </Boton>
        <Boton variante="secundario" onClick={() => exportar.mutate()} disabled={!porticos.data?.length} cargando={exportar.isPending}>
          <Icono nombre="descargar" /> Descargar Excel
        </Boton>
      </div>
      {(porticos.data ?? []).length === 0 ? (
        <p className={t.ayuda}>Aún no hay pórticos. Agrégalos o impórtalos desde Excel con sus valores normal, punta y saturación.</p>
      ) : (
        <div className={t.contenedorTabla}>
          <table className={panel.tabla} aria-label="Pórticos">
            <thead>
              <tr>
                <th scope="col">Pórtico</th>
                <th scope="col">Normal</th>
                <th scope="col">Punta</th>
                <th scope="col">Saturación</th>
                <th scope="col">
                  <span className="solo-lector">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {porticos.data!.map((p) => (
                <FilaPortico key={`${p.id}-${p.valor_normal}-${p.valor_punta}-${p.valor_saturacion}`} portico={p} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DialogoImportarPorticos abierto={importando} onCerrar={() => setImportando(false)} />
    </section>
  );
}

function DialogoImportarPorticos({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const importar = useImportarExcel('porticos');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [informe, setInforme] = useState<InformeExcel | null>(null);

  function cerrar() {
    setArchivo(null);
    setInforme(null);
    importar.reset();
    onCerrar();
  }

  return (
    <Dialogo abierto={abierto} titulo="Importar pórticos desde Excel" onCerrar={cerrar}>
      <div className={t.cuerpoDialogo}>
        <p className={t.ayuda}>Columnas: Pórtico, Normal, Punta y Saturación. Solo se guarda si ninguna fila tiene errores.</p>
        <Campo etiqueta="Planilla (.xlsx)">
          {(control) => <input {...control} type="file" accept=".xlsx" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />}
        </Campo>
        {importar.isError && <Aviso tipo="error">{mensajeDeError(importar.error)}</Aviso>}
        {informe &&
          (informe.guardadas > 0 ? (
            <Aviso>Se guardaron {informe.guardadas} pórticos en el borrador.</Aviso>
          ) : informe.con_errores > 0 ? (
            <Aviso tipo="error">
              {informe.filas
                .filter((f) => f.errores.length)
                .map((f) => `Fila ${f.fila}: ${f.errores.join(' ')}`)
                .join(' · ')}
            </Aviso>
          ) : (
            <Aviso>{informe.validas} filas listas para guardar.</Aviso>
          ))}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={cerrar}>
          {informe?.guardadas ? 'Cerrar' : 'Cancelar'}
        </Boton>
        {!informe?.guardadas && (
          <Boton
            disabled={!archivo}
            cargando={importar.isPending}
            onClick={() => archivo && importar.mutate({ archivo, confirmar: Boolean(informe && informe.con_errores === 0) }, { onSuccess: setInforme })}
          >
            {informe && informe.con_errores === 0 ? `Guardar ${informe.validas} pórticos` : 'Revisar planilla'}
          </Boton>
        )}
      </div>
    </Dialogo>
  );
}

function Tramos() {
  const tramos = useLista('tramos-peaje');
  const zonas = useLista('zonas');
  const porticos = useLista('porticos');
  const guardar = useGuardar('tramos-peaje');
  const borrar = useBorrar('tramos-peaje');
  const [porQuitar, setPorQuitar] = useState<{ id: number; nombre: string } | null>(null);
  const [zonaA, setZonaA] = useState('');
  const [zonaB, setZonaB] = useState('');
  const [elegidos, setElegidos] = useState<number[]>([]);
  const [error, setError] = useState<string>();
  const nombreZona = useMemo(() => new Map((zonas.data ?? []).map((z) => [z.id, z.nombre])), [zonas.data]);
  const nombrePortico = useMemo(() => new Map((porticos.data ?? []).map((p) => [p.id, p])), [porticos.data]);

  function agregar(evento: FormEvent) {
    evento.preventDefault();
    if (!zonaA || !zonaB || !elegidos.length) return setError('Elige las dos zonas y al menos un pórtico.');
    setError(undefined);
    guardar.mutate(
      { zona_a: Number(zonaA), zona_b: Number(zonaB), porticos: elegidos },
      {
        onSuccess: () => setElegidos([]),
        onError: (e) => setError(erroresDeCampos(e, []).generales.join(' ') || mensajeDeError(e)),
      },
    );
  }

  const selectorZona = (valor: string, cambiar: (v: string) => void, etiqueta: string) => (
    <Campo etiqueta={etiqueta}>
      {(control) => (
        <select {...control} value={valor} onChange={(e) => cambiar(e.target.value)}>
          <option value="">Elige…</option>
          {(zonas.data ?? []).map((z) => (
            <option key={z.id} value={z.id}>
              {z.nombre}
            </option>
          ))}
        </select>
      )}
    </Campo>
  );

  return (
    <section className={t.seccion} aria-labelledby="tramos-titulo">
      <h2 id="tramos-titulo">Tramos</h2>
      <DialogoQuitar
        que={porQuitar ? `el tramo ${porQuitar.nombre}` : null}
        usos="Los viajes entre esas zonas dejarán de sumar peajes estimados."
        cargando={borrar.isPending}
        error={borrar.error}
        onCerrar={() => setPorQuitar(null)}
        onConfirmar={() => borrar.mutate(porQuitar!.id, { onSuccess: () => setPorQuitar(null) })}
      />
      <p className={t.ayuda}>
        Un tramo es el camino entre dos zonas y los pórticos que cruza (vale en los dos sentidos). Por ejemplo, Aeropuerto ↔ Oriente
        cruza los pórticos de Costanera Norte.
      </p>
      {(tramos.data ?? []).length > 0 && (
        <ul className={t.lista} aria-label="Tramos">
          {tramos.data!.map((tramo) => {
            const total = tramo.porticos.reduce((s, id) => s + (nombrePortico.get(id)?.valor_normal ?? 0), 0);
            return (
              <li key={tramo.id} className={t.barra}>
                <span>
                  <strong>
                    {nombreZona.get(tramo.zona_a)} ↔ {nombreZona.get(tramo.zona_b)}
                  </strong>
                  : {tramo.porticos.map((id) => nombrePortico.get(id)?.nombre).join(', ')} ({pesos(total)} en horario normal)
                </span>
                <button type="button" className={t.botonIcono} aria-label={`Quitar el tramo ${nombreZona.get(tramo.zona_a)} ↔ ${nombreZona.get(tramo.zona_b)}`} onClick={() => setPorQuitar({ id: tramo.id, nombre: `${nombreZona.get(tramo.zona_a)} ↔ ${nombreZona.get(tramo.zona_b)}` })}>
                  <Icono nombre="basurero" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form onSubmit={agregar} className={t.columna} noValidate>
        <div className={t.grilla}>
          {selectorZona(zonaA, setZonaA, 'Entre la zona')}
          {selectorZona(zonaB, setZonaB, 'Y la zona')}
        </div>
        {(porticos.data ?? []).length > 0 && (
          <fieldset className={t.seccion}>
            <legend>Pórticos que cruza</legend>
            <div className={t.opciones}>
              {porticos.data!.map((p) => (
                <label key={p.id} className={t.opcion}>
                  <input type="checkbox" checked={elegidos.includes(p.id)} onChange={(e) => setElegidos(e.target.checked ? [...elegidos, p.id] : elegidos.filter((x) => x !== p.id))} />
                  {p.nombre}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div>
          <Boton type="submit" variante="secundario" cargando={guardar.isPending}>
            <Icono nombre="mas" /> Agregar tramo
          </Boton>
        </div>
      </form>
    </section>
  );
}

function Franjas() {
  const franjas = useLista('franjas-peaje');
  const guardar = useGuardar('franjas-peaje');
  const borrar = useBorrar('franjas-peaje');
  const [porQuitar, setPorQuitar] = useState<{ id: number; nombre: string } | null>(null);
  const [dias, setDias] = useState<number[]>([0, 1, 2, 3, 4]);
  const [desde, setDesde] = useState('07:00');
  const [hasta, setHasta] = useState('10:00');
  const [tipo, setTipo] = useState<FranjaPeaje['tipo']>('PUNTA');
  const [error, setError] = useState<string>();

  function agregar(evento: FormEvent) {
    evento.preventDefault();
    if (!dias.length) return setError('Elige al menos un día.');
    setError(undefined);
    guardar.mutate({ dias, desde, hasta, tipo }, { onError: (e) => setError(erroresDeCampos(e, []).generales.join(' ') || mensajeDeError(e)) });
  }

  return (
    <section className={t.seccion} aria-labelledby="franjas-titulo">
      <h2 id="franjas-titulo">Horarios punta y saturación</h2>
      <p className={t.ayuda}>Fuera de estas franjas rige el valor normal.</p>
      <DialogoQuitar
        que={porQuitar?.nombre ?? null}
        usos="En ese horario los pórticos pasarán a cobrar su valor normal."
        cargando={borrar.isPending}
        error={borrar.error}
        onCerrar={() => setPorQuitar(null)}
        onConfirmar={() => borrar.mutate(porQuitar!.id, { onSuccess: () => setPorQuitar(null) })}
      />
      {(franjas.data ?? []).length > 0 && (
        <ul className={t.chips} aria-label="Franjas">
          {franjas.data!.map((f) => (
            <li key={f.id} className={t.chip}>
              {f.tipo === 'PUNTA' ? 'Punta' : 'Saturación'}: {f.dias.map((d) => DIAS_CORTOS[d]).join(', ')} {f.desde.slice(0, 5)}–{f.hasta.slice(0, 5)}
              <button type="button" className={t.botonIcono} aria-label={`Quitar la franja ${f.tipo === 'PUNTA' ? 'punta' : 'saturación'} de ${f.desde.slice(0, 5)}`} onClick={() => setPorQuitar({ id: f.id, nombre: `la franja ${f.tipo === 'PUNTA' ? 'punta' : 'saturación'} de ${f.desde.slice(0, 5)} a ${f.hasta.slice(0, 5)}` })}>
                <Icono nombre="cerrar" tamano={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={agregar} className={t.columna} noValidate>
        <fieldset className={t.seccion}>
          <legend>Días</legend>
          <div className={t.opciones}>
            {DIAS.map((dia, i) => (
              <label key={dia} className={t.opcion}>
                <input type="checkbox" checked={dias.includes(i)} onChange={(e) => setDias(e.target.checked ? [...dias, i].sort() : dias.filter((x) => x !== i))} />
                {dia}
              </label>
            ))}
          </div>
        </fieldset>
        <div className={t.grilla}>
          <Campo etiqueta="Desde">{(control) => <input {...control} type="time" value={desde} onChange={(e) => setDesde(e.target.value)} />}</Campo>
          <Campo etiqueta="Hasta">{(control) => <input {...control} type="time" value={hasta} onChange={(e) => setHasta(e.target.value)} />}</Campo>
          <Campo etiqueta="Tipo">
            {(control) => (
              <select {...control} value={tipo} onChange={(e) => setTipo(e.target.value as FranjaPeaje['tipo'])}>
                <option value="PUNTA">Punta</option>
                <option value="SATURACION">Saturación</option>
              </select>
            )}
          </Campo>
        </div>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div>
          <Boton type="submit" variante="secundario" cargando={guardar.isPending}>
            <Icono nombre="mas" /> Agregar franja
          </Boton>
        </div>
      </form>
    </section>
  );
}

function FormularioPolitica({ politica }: { politica: PoliticaPeajes }) {
  const guardarPolitica = useGuardarPoliticaPeajes();
  const { guardar, pendiente } = useAutoguardado();
  const [montoFijo, setMontoFijo] = useState<number | null>(politica.monto_fijo ?? null);
  const [tope, setTope] = useState<number | null>(politica.tope_sin_aprobacion ?? null);
  const modo = politica.modo ?? 'INCLUIDOS';
  const paga = politica.paga ?? 'PASAJERO';
  const enviar = (cambio: Partial<PoliticaPeajes>) => void guardar(() => guardarPolitica.mutateAsync(cambio));

  return (
    <div className={t.columna}>
      <fieldset className={t.modosAnchos}>
        <legend className="solo-lector">Cómo se cobran los peajes</legend>
        {MODOS.map((m) => (
          <label key={m.valor} className={t.modo}>
            <input
              type="radio"
              name="modo-peajes"
              value={m.valor}
              checked={modo === m.valor}
              onChange={() => enviar({ modo: m.valor, ...(m.valor === 'FIJO' ? { monto_fijo: montoFijo ?? 2000 } : {}) })}
            />
            <div>
              <strong>{m.titulo}</strong>
              <span>{m.texto}</span>
            </div>
          </label>
        ))}
      </fieldset>
      {modo === 'FIJO' && (
        <CampoMonto
          etiqueta="Monto por viaje"
          valor={montoFijo}
          onCambiar={(v) => {
            setMontoFijo(v);
            pendiente(true);
          }}
          onBlur={() => (montoFijo !== null && montoFijo !== politica.monto_fijo ? enviar({ monto_fijo: montoFijo }) : pendiente(false))}
        />
      )}
      {modo === 'COSTO_REAL' && (
        <div className={t.grilla}>
          <CampoMonto
            etiqueta="Sin aprobación hasta"
            valor={tope}
            placeholder="Sin tope"
            ayuda="Sobre este monto, el despacho lo aprueba."
            onCambiar={(v) => {
              setTope(v);
              pendiente(true);
            }}
            onBlur={() => (tope !== politica.tope_sin_aprobacion ? enviar({ tope_sin_aprobacion: tope }) : pendiente(false))}
          />
          <Casilla checked={politica.requiere_comprobante ?? false} onChange={(e) => enviar({ requiere_comprobante: e.target.checked })}>
            Pide la foto del comprobante
          </Casilla>
        </div>
      )}
      {modo !== 'INCLUIDOS' && (
        <>
          <Segmentado
            etiqueta="¿Quién los paga?"
            valor={paga}
            onCambiar={(valor) => enviar({ paga: valor })}
            opciones={[
              { valor: 'PASAJERO', texto: 'El pasajero' },
              { valor: 'EMPRESA', texto: 'La empresa' },
            ]}
          />
          {paga === 'EMPRESA' && (
            <Segmentado
              etiqueta="Cómo se le devuelven al conductor"
              valor={politica.reembolso ?? 'DESCUENTO_EN_CAJA'}
              onCambiar={(valor) => enviar({ reembolso: valor })}
              opciones={[
                { valor: 'DESCUENTO_EN_CAJA', texto: 'Se descuentan en la caja' },
                { valor: 'PAGO_APARTE', texto: 'Se pagan aparte' },
              ]}
            />
          )}
        </>
      )}
      {guardarPolitica.isError && <Aviso tipo="error">{mensajeDeError(guardarPolitica.error)}</Aviso>}
    </div>
  );
}

/** «En un viaje»: el efecto de la opción elegida, en pesos, sobre un viaje de ejemplo de $25.000. */
function EjemploPeajes({ politica }: { politica: PoliticaPeajes | undefined }) {
  const porticos = useLista('porticos');
  const precio = 25000;
  const modo = politica?.modo ?? 'INCLUIDOS';
  const empresa = politica?.paga === 'EMPRESA';
  const peaje =
    modo === 'FIJO'
      ? (politica?.monto_fijo ?? 0)
      : modo === 'ESTIMADOS'
        ? (porticos.data ?? []).slice(0, 2).reduce((suma, p) => suma + p.valor_normal, 0) || 3200
        : modo === 'COSTO_REAL'
          ? 3200
          : 0;
  const cobro = modo === 'INCLUIDOS' || empresa ? precio : precio + peaje;
  const como =
    modo === 'ESTIMADOS'
      ? `cruza ${Math.min((porticos.data ?? []).length, 2) || 2} pórticos (${pesos(peaje)} en horario normal)`
      : modo === 'COSTO_REAL'
        ? `el conductor paga ${pesos(peaje)} en peajes`
        : modo === 'FIJO'
          ? `se suma el monto fijo de ${pesos(peaje)}`
          : 'los peajes van dentro del precio';
  return (
    <aside className={t.lateral} aria-labelledby="en-un-viaje">
      <h2 id="en-un-viaje">En un viaje</h2>
      <p>
        Viaje de {pesos(precio)} donde {como}: el pasajero paga <strong>{pesos(cobro)}</strong>.
      </p>
      {modo !== 'INCLUIDOS' && empresa && (
        <p className={t.ayuda}>
          Los paga la empresa: al conductor se le devuelven {pesos(peaje)}{' '}
          {politica?.reembolso === 'PAGO_APARTE' ? 'aparte (se informa en el cierre de caja).' : 'descontándolos de lo que rinde en la caja.'}
        </p>
      )}
      {modo === 'INCLUIDOS' && <p className={t.ayuda}>El total no cambia y no hay nada que rendir aparte.</p>}
    </aside>
  );
}

export function Peajes() {
  const politica = usePoliticaPeajes();
  const modo = politica.data?.modo ?? 'INCLUIDOS';
  return (
    <div className={t.conLateral}>
      <div className={t.columna}>
        {politica.isPending ? (
          <p>Cargando la configuración de peajes…</p>
        ) : politica.isError ? (
          <Aviso tipo="error">{mensajeDeError(politica.error, 'la configuración de peajes')}</Aviso>
        ) : (
          <FormularioPolitica politica={politica.data} />
        )}
        {modo === 'ESTIMADOS' && (
          <>
            <Porticos />
            <Tramos />
            <Franjas />
          </>
        )}
      </div>
      <EjemploPeajes politica={politica.data} />
    </div>
  );
}
