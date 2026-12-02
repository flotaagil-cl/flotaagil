/**
 * CC-28 (HU-84, pulido): «Prueba un viaje». Los ejemplos y «Probar este viaje» llenan el formulario a la vista;
 * el resultado va en una línea y, si hay vigente y borrador, compara «Hoy cobra $X → borrador $Y».
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { montoConSigno, textoMonto } from '../diseno/monto';
import { CampoFechaHora } from '../formularios/CampoFechaHora';
import { Campo } from '../formularios/Campo';
import { aIso, campoDeInstante, instanteDeCampo, type ValorFechaHora } from '../hora/hora';
import { useCategorias, useComunas, useLista, useResumen, useSimular, type Cotizacion, type Simulacion } from './api';
import { mensajeDeError } from './errores';
import { pesos } from './textos';
import { viajeDeRuta, type Lugar, type Prueba } from './viajeDePrueba';
import t from './tarifas.module.css';

const ORIGENES: Record<string, string> = {
  PRECIO_FIJO: 'Precio por ruta',
  REGLA: 'Regla',
  GENERAL: 'Regla general',
  MANUAL: 'Precio manual',
};

function lugar(valor: Lugar): Simulacion['origen'] {
  return valor.startsWith('z:') ? { zona: valor.slice(2) } : { comuna: valor.slice(2) };
}

type Calculo = { borrador?: Cotizacion; vigente?: Cotizacion };

export function Simulador({ titulo = 'Prueba un viaje', prueba }: { titulo?: string; prueba?: Prueba | null }) {
  const resumen = useResumen();
  const comunas = useComunas();
  const zonas = useLista('zonas');
  const precios = useLista('precios-fijos');
  const categorias = useCategorias();
  const simularBorrador = useSimular();
  const simularVigente = useSimular();
  const caja = useRef<HTMLElement>(null);

  const [origen, setOrigen] = useState<Lugar>('');
  const [destino, setDestino] = useState<Lugar>('');
  const [fecha, setFecha] = useState<ValorFechaHora>(() => campoDeInstante(new Date(Date.now() + 3600_000).toISOString()));
  const [km, setKm] = useState('');
  const [minutos, setMinutos] = useState('');
  const [categoria, setCategoria] = useState('');
  const [pasajeros, setPasajeros] = useState('1');
  const [maletas, setMaletas] = useState('0');
  const [error, setError] = useState<string>();
  const [calculo, setCalculo] = useState<Calculo | null>(null);
  const [cargando, setCargando] = useState(false);
  const [llenado, setLlenado] = useState<string | null>(null);

  const hayBorrador = Boolean(resumen.data?.borrador);
  const hayVigente = Boolean(resumen.data?.vigente);
  const nombresZonas = useMemo(() => new Map((zonas.data ?? []).map((z) => [z.id, z.nombre])), [zonas.data]);
  const ejemplos = useMemo(() => {
    const lista: Prueba[] = (precios.data ?? []).slice(0, 3).map((p, i) => viajeDeRuta(p, nombresZonas, -i - 1));
    const comuna = comunas.data?.[0]?.codigo;
    if (comuna) lista.push({ clave: -9, texto: '10 km y 20 min', origen: `c:${comuna}`, destino: `c:${comuna}`, km: '10', minutos: '20' });
    return lista;
  }, [precios.data, nombresZonas, comunas.data]);

  async function calcular(valores: Omit<Prueba, 'clave' | 'texto'> = {}) {
    const o = valores.origen ?? origen;
    const d = valores.destino ?? destino;
    const instante = instanteDeCampo(valores.fecha ?? fecha);
    if (!o || !d) return setError('Elige el origen y el destino.');
    if (!instante.ok) return setError(instante.mensaje);
    setError(undefined);
    const kmTexto = valores.km ?? km;
    const minTexto = valores.minutos ?? minutos;
    const cat = valores.categoria ?? categoria;
    const cuerpo: Simulacion = {
      origen: lugar(o),
      destino: lugar(d),
      fecha_hora: aIso(instante.instante),
      km: kmTexto ? kmTexto.replace(',', '.') : null,
      minutos: minTexto ? Number(minTexto) : null,
      categoria: cat ? Number(cat) : null,
      pasajeros: Number(valores.pasajeros ?? pasajeros) || 1,
      maletas: Number(valores.maletas ?? maletas) || 0,
      tipo_reserva: 'NORMAL',
    };
    setCargando(true);
    const [b, v] = await Promise.allSettled([
      hayBorrador ? simularBorrador.mutateAsync({ ...cuerpo, version: 'borrador' }) : Promise.resolve(undefined),
      hayVigente ? simularVigente.mutateAsync({ ...cuerpo, version: 'vigente' }) : Promise.resolve(undefined),
    ]);
    setCargando(false);
    setCalculo({
      borrador: b.status === 'fulfilled' ? b.value : undefined,
      vigente: v.status === 'fulfilled' ? v.value : undefined,
    });
  }

  /** Llena el formulario a la vista (con un resaltado breve) y calcula. */
  function usar(entrada: Prueba) {
    // Si la regla no pide un lugar, el viaje parte y termina en uno cualquiera de la tarifa.
    const cualquiera = zonas.data?.[0] ? `z:${zonas.data[0].nombre}` : comunas.data?.[0] ? `c:${comunas.data[0].codigo}` : '';
    const prueba = { ...entrada, origen: entrada.origen ?? cualquiera, destino: entrada.destino ?? cualquiera };
    setOrigen(prueba.origen);
    setDestino(prueba.destino);
    setKm(prueba.km ?? '');
    setMinutos(prueba.minutos ?? '');
    if (prueba.pasajeros) setPasajeros(prueba.pasajeros);
    if (prueba.maletas) setMaletas(prueba.maletas);
    setCategoria(prueba.categoria ?? '');
    if (prueba.fecha) setFecha(prueba.fecha);
    setLlenado(prueba.texto);
    void calcular(prueba);
  }

  // «Probar este viaje» desde una regla o una ruta.
  const ultima = useRef<number | null>(null);
  useEffect(() => {
    if (!prueba || prueba.clave === ultima.current) return;
    ultima.current = prueba.clave;
    usar(prueba);
    caja.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prueba]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    setLlenado(null);
    void calcular();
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

  const falla = simularBorrador.error ?? simularVigente.error;
  return (
    <aside ref={caja} className={t.lateral} aria-labelledby="simulador-titulo">
      <h2 id="simulador-titulo">{titulo}</h2>
      {ejemplos.length > 0 && (
        <div className={t.ejemplos} role="group" aria-label="Viajes de ejemplo">
          {ejemplos.map((e) => (
            <Boton key={e.texto} variante="secundario" onClick={() => usar(e)}>
              {e.texto}
            </Boton>
          ))}
        </div>
      )}
      <form onSubmit={enviar} className={t.columna} data-llenado={llenado ? true : undefined} noValidate key={llenado ?? 'manual'}>
        {llenado && (
          <p className={t.ayuda} role="status">
            Formulario llenado con: {llenado}
          </p>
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
        <Boton type="submit" cargando={cargando}>
          Calcular
        </Boton>
      </form>
      {falla && !calculo?.borrador && !calculo?.vigente && <Aviso tipo="error">{mensajeDeError(falla)}</Aviso>}
      {calculo && <Resultado calculo={calculo} />}
    </aside>
  );
}

function lineaResultado(c: Cotizacion): string {
  if (c.por_calcular) return `Precio por calcular: ${c.por_calcular}`;
  // El nombre de una ruta ya dice «Precio por ruta …»: no se repite el origen.
  const desde = c.nombre.startsWith('Precio') ? c.nombre : `${ORIGENES[c.origen_precio ?? ''] ?? '—'} «${c.nombre}»`;
  return `${textoMonto(c.total)} · ${desde}${c.feriado ? ' · día feriado' : ''}`;
}

function Resultado({ calculo }: { calculo: Calculo }) {
  const principal = calculo.borrador ?? calculo.vigente!;
  const { borrador, vigente } = calculo;
  const compara = borrador && vigente && !borrador.por_calcular && !vigente.por_calcular;
  return (
    <section aria-live="polite" aria-labelledby="resultado-titulo" className={t.columna}>
      <h3 id="resultado-titulo">Resultado</h3>
      <p className={t.lineaResultado}>{lineaResultado(principal)}</p>
      {compara && (
        <p className={t.comparacion}>
          Hoy cobra {textoMonto(vigente.total)} → borrador {textoMonto(borrador.total)}
          {borrador.total !== vigente.total ? ` (${montoConSigno(borrador.total - vigente.total)})` : ' (sin cambio)'}
        </p>
      )}
      {!principal.por_calcular && (
        <details>
          <summary>Ver desglose</summary>
          <dl className={t.desglose}>
            {principal.lineas.map((linea, i) => (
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
              <dd>{textoMonto(principal.total)}</dd>
            </div>
          </dl>
        </details>
      )}
    </section>
  );
}
