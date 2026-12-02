/** CC-28 (HU-84): «Prueba un viaje». Simula contra el borrador (o la vigente) y muestra de dónde sale el precio. */

import { useMemo, useState, type FormEvent } from 'react';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Segmentado } from '../diseno/Segmentado';
import { CampoFechaHora } from '../formularios/CampoFechaHora';
import { Campo } from '../formularios/Campo';
import { aIso, campoDeInstante, instanteDeCampo, type ValorFechaHora } from '../hora/hora';
import { useCategorias, useComunas, useLista, useResumen, useSimular, type Cotizacion, type PrecioFijo, type Simulacion } from './api';
import { mensajeDeError } from './errores';
import { pesos } from './textos';
import t from './tarifas.module.css';

const ORIGENES: Record<string, string> = {
  PRECIO_FIJO: 'Precio por ruta',
  REGLA: 'Regla',
  GENERAL: 'Regla general',
  MANUAL: 'Precio manual',
};

/** «z:Aeropuerto» o «c:13123». */
type Lugar = string;

function lugar(valor: Lugar): Simulacion['origen'] {
  return valor.startsWith('z:') ? { zona: valor.slice(2) } : { comuna: valor.slice(2) };
}

interface Ejemplo {
  texto: string;
  origen: Lugar;
  destino: Lugar;
  km?: string;
  minutos?: string;
}

function ejemplos(precios: PrecioFijo[], zonas: Map<number, string>, primeraComuna?: string): Ejemplo[] {
  const lista: Ejemplo[] = precios.slice(0, 3).map((p) => ({
    texto: `${p.origen_nombre} → ${p.destino_nombre}`,
    origen: p.origen_zona ? `z:${zonas.get(p.origen_zona) ?? ''}` : `c:${p.origen_comuna ?? ''}`,
    destino: p.destino_zona ? `z:${zonas.get(p.destino_zona) ?? ''}` : `c:${p.destino_comuna ?? ''}`,
  }));
  if (primeraComuna) lista.push({ texto: '10 km y 20 min', origen: `c:${primeraComuna}`, destino: `c:${primeraComuna}`, km: '10', minutos: '20' });
  return lista;
}

export function Simulador({ titulo = 'Prueba un viaje' }: { titulo?: string }) {
  const resumen = useResumen();
  const comunas = useComunas();
  const zonas = useLista('zonas');
  const precios = useLista('precios-fijos');
  const categorias = useCategorias();
  const simular = useSimular();

  const [origen, setOrigen] = useState<Lugar>('');
  const [destino, setDestino] = useState<Lugar>('');
  const [fecha, setFecha] = useState<ValorFechaHora>(() => campoDeInstante(new Date(Date.now() + 3600_000).toISOString()));
  const [km, setKm] = useState('');
  const [minutos, setMinutos] = useState('');
  const [categoria, setCategoria] = useState('');
  const [pasajeros, setPasajeros] = useState('1');
  const [maletas, setMaletas] = useState('0');
  const [version, setVersion] = useState<'borrador' | 'vigente'>('borrador');
  const [error, setError] = useState<string>();

  const hayBorrador = Boolean(resumen.data?.borrador);
  const hayVigente = Boolean(resumen.data?.vigente);
  const contra = hayBorrador && hayVigente ? version : hayBorrador ? 'borrador' : 'vigente';

  const nombresZonas = useMemo(() => new Map((zonas.data ?? []).map((z) => [z.id, z.nombre])), [zonas.data]);
  const listaEjemplos = useMemo(
    () => ejemplos(precios.data ?? [], nombresZonas, comunas.data?.[0]?.codigo),
    [precios.data, nombresZonas, comunas.data],
  );

  function enviar(evento?: FormEvent, datos?: Partial<Ejemplo>) {
    evento?.preventDefault();
    const o = datos?.origen ?? origen;
    const d = datos?.destino ?? destino;
    const instante = instanteDeCampo(fecha);
    if (!o || !d) return setError('Elige el origen y el destino.');
    if (!instante.ok) return setError(instante.mensaje);
    setError(undefined);
    const kmTexto = datos?.km ?? km;
    const minTexto = datos?.minutos ?? minutos;
    simular.mutate({
      version: contra,
      origen: lugar(o),
      destino: lugar(d),
      fecha_hora: aIso(instante.instante),
      km: kmTexto ? kmTexto.replace(',', '.') : null,
      minutos: minTexto ? Number(minTexto) : null,
      categoria: categoria ? Number(categoria) : null,
      pasajeros: Number(pasajeros) || 1,
      maletas: Number(maletas) || 0,
      tipo_reserva: 'NORMAL',
    });
  }

  function usarEjemplo(ejemplo: Ejemplo) {
    setOrigen(ejemplo.origen);
    setDestino(ejemplo.destino);
    setKm(ejemplo.km ?? '');
    setMinutos(ejemplo.minutos ?? '');
    enviar(undefined, ejemplo);
  }

  if (!hayBorrador && !hayVigente && !resumen.isPending) {
    return (
      <aside className={t.lateral} aria-labelledby="simulador-titulo">
        <h2 id="simulador-titulo">{titulo}</h2>
        <p className={t.ayuda}>Agrega precios o reglas para probar cuánto costaría un viaje.</p>
      </aside>
    );
  }

  const opcionesLugar = (
    <>
      <option value="">Elige…</option>
      {(zonas.data ?? []).length > 0 && (
        <optgroup label="Zonas">
          {zonas.data!.map((z) => (
            <option key={z.id} value={`z:${z.nombre}`}>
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
    </>
  );

  return (
    <aside className={t.lateral} aria-labelledby="simulador-titulo">
      <h2 id="simulador-titulo">{titulo}</h2>
      {listaEjemplos.length > 0 && (
        <div className={t.ejemplos} role="group" aria-label="Viajes de ejemplo">
          {listaEjemplos.map((e) => (
            <Boton key={e.texto} variante="secundario" onClick={() => usarEjemplo(e)}>
              {e.texto}
            </Boton>
          ))}
        </div>
      )}
      <form onSubmit={enviar} className={t.columna} noValidate>
        {hayBorrador && hayVigente && (
          <Segmentado
            etiqueta="Calcular con"
            valor={version}
            onCambiar={setVersion}
            opciones={[
              { valor: 'borrador', texto: 'Borrador' },
              { valor: 'vigente', texto: 'Vigente' },
            ]}
          />
        )}
        <Campo etiqueta="Desde">
          {(control) => (
            <select {...control} value={origen} onChange={(e) => setOrigen(e.target.value)}>
              {opcionesLugar}
            </select>
          )}
        </Campo>
        <Campo etiqueta="Hasta">
          {(control) => (
            <select {...control} value={destino} onChange={(e) => setDestino(e.target.value)}>
              {opcionesLugar}
            </select>
          )}
        </Campo>
        <CampoFechaHora etiqueta="Recogida" nombre="fecha_hora" valor={fecha} alCambiar={setFecha} />
        <div className={t.grilla}>
          <Campo etiqueta="Km">
            {(control) => <input {...control} inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Minutos">
            {(control) => <input {...control} inputMode="numeric" value={minutos} onChange={(e) => setMinutos(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Pasajeros">
            {(control) => <input {...control} type="number" min={1} value={pasajeros} onChange={(e) => setPasajeros(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Maletas">
            {(control) => <input {...control} type="number" min={0} value={maletas} onChange={(e) => setMaletas(e.target.value)} />}
          </Campo>
        </div>
        {(categorias.data ?? []).length > 0 && (
          <Campo etiqueta="Vehículo">
            {(control) => (
              <select {...control} value={categoria} onChange={(e) => setCategoria(e.target.value)}>
                <option value="">Todos</option>
                {categorias.data!.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        )}
        {error && <Aviso tipo="error">{error}</Aviso>}
        <Boton type="submit" cargando={simular.isPending}>
          Calcular
        </Boton>
      </form>
      {simular.isError && <Aviso tipo="error">{mensajeDeError(simular.error)}</Aviso>}
      {simular.data && <Resultado cotizacion={simular.data} />}
    </aside>
  );
}

export function Resultado({ cotizacion }: { cotizacion: Cotizacion }) {
  return (
    <section aria-live="polite" aria-labelledby="resultado-titulo" className={t.columna}>
      <h3 id="resultado-titulo">Resultado</h3>
      {cotizacion.por_calcular ? (
        <Aviso>Precio por calcular: {cotizacion.por_calcular}</Aviso>
      ) : (
        <>
          <p className={t.ayuda}>
            Sale de: <strong>{ORIGENES[cotizacion.origen_precio ?? ''] ?? '—'}</strong> «{cotizacion.nombre}»
            {cotizacion.feriado ? ' · día feriado' : ''}
          </p>
          <dl className={t.desglose}>
            {cotizacion.lineas.map((linea, i) => (
              <div key={i}>
                <dt>
                  {linea.concepto}
                  {linea.cantidad > 1 ? ` × ${linea.cantidad}` : ''}
                </dt>
                <dd>{pesos(linea.monto)}</dd>
              </div>
            ))}
            <div className={t.total}>
              <dt>Total</dt>
              <dd>{pesos(cotizacion.total)}</dd>
            </div>
          </dl>
        </>
      )}
    </section>
  );
}
