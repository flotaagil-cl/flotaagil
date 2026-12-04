/**
 * CC-28 (HU-84, pulido): pestaña «Zonas». Por comunas o una zona dibujada en el mapa (un área de la empresa, como el
 * aeropuerto; no se dibujan aquí, DC-99). Cada tarjeta muestra su forma en un mapa pequeño.
 */

import { useMemo, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from './BotonPanel';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Insignia } from '../diseno/Tarjeta';
import { Esqueleto } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import { useBorrar, useComunas, useGeocercas, useGuardar, useLista, type Zona } from './api';
import { erroresDeCampos, mensajeDeError } from './errores';
import { MapaZona } from './MapaZona';
import { condiciones, normalizarTexto } from './textos';
import t from './tarifas.module.css';

function FormularioZona({ zona, tipo, onCerrar }: { zona?: Zona; tipo: Zona['tipo']; onCerrar: () => void }) {
  const guardar = useGuardar('zonas');
  const comunas = useComunas();
  const geocercas = useGeocercas();
  const [nombre, setNombre] = useState(zona?.nombre ?? '');
  const [elegidas, setElegidas] = useState<string[]>(zona?.comunas ?? []);
  const [geocerca, setGeocerca] = useState(zona?.geocerca ? String(zona.geocerca) : '');
  const [filtro, setFiltro] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [generales, setGenerales] = useState<string[]>([]);

  const [iniciales] = useState<Set<string>>(() => new Set(zona?.comunas ?? []));
  const termino = normalizarTexto(filtro.trim());
  const visibles = useMemo(() => {
    const filtradas = (comunas.data ?? []).filter((c) => !termino || normalizarTexto(c.nombre).includes(termino));
    if (!iniciales.size) return filtradas;
    return [...filtradas].sort((a, b) => Number(iniciales.has(b.codigo)) - Number(iniciales.has(a.codigo)));
  }, [comunas.data, iniciales, termino]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!nombre.trim()) locales.nombre = 'Indica el nombre.';
    if (tipo === 'COMUNAS' && !elegidas.length) locales.comunas = 'Elige al menos una comuna.';
    if (tipo === 'AREA' && !geocerca) locales.geocerca = 'Elige el área.';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return;
    guardar.mutate(
      {
        ...(zona ? { id: zona.id } : {}),
        nombre: nombre.trim(),
        tipo,
        comunas: tipo === 'COMUNAS' ? elegidas : [],
        geocerca: tipo === 'AREA' ? Number(geocerca) : null,
      },
      {
        onSuccess: onCerrar,
        onError: (error) => {
          const r = erroresDeCampos(error, ['nombre', 'comunas', 'geocerca', 'tipo']);
          setErrores(r.campos);
          setGenerales(r.generales);
        },
      },
    );
  }

  return (
    <form onSubmit={enviar} noValidate>
      <div className={t.cuerpoDialogo}>
        <Campo etiqueta="Nombre" error={errores.nombre} ayuda="Las reglas la nombran así; si la renombras, revisa sus condiciones.">
          {(control) => <input {...control} maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} />}
        </Campo>
        {tipo === 'AREA' ? (
          <Campo etiqueta="Área dibujada en el mapa" error={errores.geocerca} ayuda="Un viaje está en la zona si el punto cae dentro del área.">
            {(control) => (
              <select {...control} value={geocerca} onChange={(e) => setGeocerca(e.target.value)}>
                <option value="">Elige…</option>
                {(geocercas.data ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.nombre}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        ) : (
          <fieldset className={t.seccion}>
            <legend>Comunas ({elegidas.length})</legend>
            <Campo etiqueta="Buscar comuna">
              {(control) => <input {...control} type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} />}
            </Campo>
            <div className={t.multiple}>
              {visibles.map((c) => (
                <label key={c.codigo} className={t.opcion}>
                  <input
                    type="checkbox"
                    checked={elegidas.includes(c.codigo)}
                    onChange={(e) => setElegidas(e.target.checked ? [...elegidas, c.codigo] : elegidas.filter((x) => x !== c.codigo))}
                  />
                  {c.nombre}
                </label>
              ))}
              {!visibles.length && <p className={t.ayuda}>{comunas.data?.length ? 'Ninguna comuna con ese nombre.' : 'El catálogo de comunas está vacío.'}</p>}
            </div>
            {errores.comunas && (
              <p className={t.errores} role="alert">
                {errores.comunas}
              </p>
            )}
          </fieldset>
        )}
        {generales.length > 0 && <Aviso tipo="error">{generales.join(' ')}</Aviso>}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={onCerrar}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardar.isPending}>
          {zona ? 'Aplicar cambios' : 'Agregar zona'}
        </Boton>
      </div>
    </form>
  );
}

export function Zonas() {
  const lista = useLista('zonas');
  const comunas = useComunas();
  const reglas = useLista('reglas');
  const precios = useLista('precios-fijos');
  const geocercas = useGeocercas();
  const borrar = useBorrar('zonas');
  const [editando, setEditando] = useState<{ zona?: Zona; tipo: Zona['tipo'] } | null>(null);
  const [porBorrar, setPorBorrar] = useState<Zona | null>(null);

  const nombresComuna = useMemo(() => new Map((comunas.data ?? []).map((c) => [c.codigo, c.nombre])), [comunas.data]);
  const nombresGeocerca = useMemo(() => new Map((geocercas.data ?? []).map((g) => [g.id, g.nombre])), [geocercas.data]);

  // Una comuna en dos zonas: las reglas y rutas de las dos le aplican (puede ser intencional, pero se avisa).
  const repetidas = useMemo(() => {
    const zonasDe = new Map<string, string[]>();
    for (const z of lista.data ?? []) {
      if (z.tipo !== 'COMUNAS') continue;
      for (const c of z.comunas ?? []) zonasDe.set(c, [...(zonasDe.get(c) ?? []), z.nombre]);
    }
    return [...zonasDe.entries()].filter(([, nombres]) => nombres.length > 1);
  }, [lista.data]);

  function usos(zona: Zona): string {
    const enPrecios = (precios.data ?? []).filter((p) => p.origen_zona === zona.id || p.destino_zona === zona.id).length;
    const enReglas = (reglas.data ?? []).filter((r) =>
      condiciones(r.condiciones).some((c) => c.dato.endsWith('_zona') && ([] as unknown[]).concat(c.valor).includes(zona.nombre)),
    ).length;
    const partes = [enPrecios && `${enPrecios} ${enPrecios === 1 ? 'precio por ruta' : 'precios por ruta'}`, enReglas && `${enReglas} ${enReglas === 1 ? 'regla' : 'reglas'}`].filter(Boolean);
    return partes.length ? `Se usa en ${partes.join(' y ')}.` : 'Aún no se usa.';
  }

  return (
    <div className={t.columna}>
      <div className={t.barra}>
        <p className={t.ayuda}>
          Agrupa comunas (por ejemplo «Oriente») o usa un área dibujada en el mapa (por ejemplo, el aeropuerto) para nombrar lugares en precios y reglas.
          Límites comunales: Biblioteca del Congreso Nacional de Chile (referenciales).
        </p>
        <div className={t.accionesZonas}>
          <Boton variante="secundario" onClick={() => setEditando({ tipo: 'AREA' })}>
            <Icono nombre="mapa" /> Zona dibujada en el mapa
          </Boton>
          <Boton onClick={() => setEditando({ tipo: 'COMUNAS' })}>
            <Icono nombre="mas" /> Zona por comunas
          </Boton>
        </div>
      </div>
      {borrar.isError && <Aviso tipo="error">{mensajeDeError(borrar.error, 'la zona')}</Aviso>}
      {repetidas.length > 0 && (
        <div className={t.avisoAmarillo} role="status">
          <strong>{repetidas.length === 1 ? 'Una comuna está en dos zonas' : `${repetidas.length} comunas están en más de una zona`}</strong>
          <ul>
            {repetidas.map(([codigo, nombres]) => (
              <li key={codigo}>
                {nombresComuna.get(codigo) ?? codigo}: {nombres.map((n) => `«${n}»`).join(' y ')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {lista.isPending ? (
        <Esqueleto etiqueta="Cargando zonas" columnas={1} />
      ) : lista.isError ? (
        <Aviso tipo="error">{mensajeDeError(lista.error, 'las zonas')}</Aviso>
      ) : !lista.data.length ? (
        <div className={panel.vacio}>
          <p>Aún no hay zonas. Crea la primera para usarla en precios por ruta y reglas.</p>
        </div>
      ) : (
        <ul className={t.lista} aria-label="Zonas">
          {lista.data.map((z) => (
            <li key={z.id} className={t.tarjeta}>
              <span className={t.numero} aria-hidden="true">
                <Icono nombre={z.tipo === 'AREA' ? 'mapa' : 'destino'} tamano={16} />
              </span>
              <div className={t.zonaConMapa}>
                <div>
                <h3>{z.nombre}</h3>
                <div className={t.insignias}>
                  <Insignia tono="neutra">{z.tipo === 'AREA' ? `Zona dibujada en el mapa: ${nombresGeocerca.get(z.geocerca ?? 0) ?? 'área'}` : 'Por comunas'}</Insignia>
                </div>
                {z.tipo === 'COMUNAS' && (
                  <ul className={t.chips} aria-label={`Comunas de ${z.nombre}`}>
                    {(z.comunas ?? []).map((c) => (
                      <li key={c} className={t.chip}>
                        {nombresComuna.get(c) ?? c}
                      </li>
                    ))}
                  </ul>
                )}
                <p className={t.ayuda}>{usos(z)}</p>
                </div>
                <MapaZona id={z.id} nombre={z.nombre} />
              </div>
              <div className={t.accionesFila}>
                <Boton variante="secundario" aria-label={`Editar ${z.nombre}`} onClick={() => setEditando({ zona: z, tipo: z.tipo })}>
                  Editar
                </Boton>
                <button type="button" className={t.botonIcono} aria-label={`Quitar ${z.nombre}`} onClick={() => setPorBorrar(z)}>
                  <Icono nombre="basurero" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialogo
        abierto={editando !== null}
        titulo={editando?.zona ? `Editar «${editando.zona.nombre}»` : editando?.tipo === 'AREA' ? 'Zona dibujada en el mapa' : 'Zona por comunas'}
        ancho="amplio"
        onCerrar={() => setEditando(null)}
      >
        {editando && <FormularioZona key={editando.zona?.id ?? editando.tipo} zona={editando.zona} tipo={editando.tipo} onCerrar={() => setEditando(null)} />}
      </Dialogo>
      <Dialogo abierto={porBorrar !== null} titulo="Quitar zona" onCerrar={() => setPorBorrar(null)}>
        <div className={t.cuerpoDialogo}>
          <p>¿Quitar «{porBorrar?.nombre}» del borrador?</p>
          <p>{porBorrar ? usos(porBorrar) : ''} Si un precio por ruta la usa, no se podrá quitar hasta cambiarlo.</p>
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
