/** CC-28 (HU-84): pestaña «Zonas». Por comunas o por área (una geocerca de la empresa); no se dibujan (DC-99). */

import { useMemo, useState, type FormEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Dialogo } from '../diseno/Dialogo';
import { Icono } from '../diseno/Icono';
import { Insignia } from '../diseno/Tarjeta';
import { Esqueleto } from '../flota/componentes/comunes';
import { Campo } from '../formularios/Campo';
import { useBorrar, useComunas, useGeocercas, useGuardar, useLista, type Zona } from './api';
import { erroresDeCampos, mensajeDeError } from './errores';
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

  const termino = normalizarTexto(filtro.trim());
  const visibles = (comunas.data ?? []).filter((c) => !termino || normalizarTexto(c.nombre).includes(termino));

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!nombre.trim()) locales.nombre = 'Indica el nombre.';
    if (tipo === 'COMUNAS' && !elegidas.length) locales.comunas = 'Elige al menos una comuna.';
    if (tipo === 'AREA' && !geocerca) locales.geocerca = 'Elige la geocerca.';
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
          <Campo etiqueta="Geocerca" error={errores.geocerca} ayuda="Un viaje está en la zona si el punto cae dentro de la geocerca.">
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
              {!visibles.length && <p className={t.ayuda}>{comunas.data?.length ? 'Ninguna comuna calza.' : 'El catálogo de comunas está vacío.'}</p>}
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
          Guardar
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

  function usos(zona: Zona): string {
    const enPrecios = (precios.data ?? []).filter((p) => p.origen_zona === zona.id || p.destino_zona === zona.id).length;
    const enReglas = (reglas.data ?? []).filter((r) =>
      condiciones(r.condiciones).some((c) => c.dato.endsWith('_zona') && ([] as unknown[]).concat(c.valor).includes(zona.nombre)),
    ).length;
    const partes = [enPrecios && `${enPrecios} ${enPrecios === 1 ? 'precio fijo' : 'precios fijos'}`, enReglas && `${enReglas} ${enReglas === 1 ? 'regla' : 'reglas'}`].filter(Boolean);
    return partes.length ? `Se usa en ${partes.join(' y ')}.` : 'Aún no se usa.';
  }

  return (
    <div className={t.columna}>
      <div className={t.barra}>
        <p className={t.ayuda}>
          Agrupa comunas (por ejemplo «Oriente») o usa una geocerca (por ejemplo, el aeropuerto) para nombrar lugares en precios y reglas.
          Límites comunales: Biblioteca del Congreso Nacional de Chile (referenciales).
        </p>
        <Boton variante="secundario" onClick={() => setEditando({ tipo: 'AREA' })}>
          <Icono nombre="mapa" /> Zona desde una geocerca
        </Boton>
        <Boton onClick={() => setEditando({ tipo: 'COMUNAS' })}>
          <Icono nombre="mas" /> Zona por comunas
        </Boton>
      </div>
      {borrar.isError && <Aviso tipo="error">{mensajeDeError(borrar.error, 'la zona')}</Aviso>}
      {lista.isPending ? (
        <Esqueleto etiqueta="Cargando zonas" columnas={1} />
      ) : lista.isError ? (
        <Aviso tipo="error">{mensajeDeError(lista.error, 'las zonas')}</Aviso>
      ) : !lista.data.length ? (
        <div className={panel.vacio}>
          <p>Aún no hay zonas. Crea la primera para usarla en precios fijos y reglas.</p>
        </div>
      ) : (
        <ul className={t.lista} aria-label="Zonas">
          {lista.data.map((z) => (
            <li key={z.id} className={t.tarjeta}>
              <span className={t.numero} aria-hidden="true">
                <Icono nombre={z.tipo === 'AREA' ? 'mapa' : 'destino'} tamano={16} />
              </span>
              <div>
                <h3>{z.nombre}</h3>
                <div className={t.insignias}>
                  <Insignia tono="neutra">{z.tipo === 'AREA' ? `Área: ${nombresGeocerca.get(z.geocerca ?? 0) ?? 'geocerca'}` : 'Por comunas'}</Insignia>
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
        titulo={editando?.zona ? `Editar «${editando.zona.nombre}»` : editando?.tipo === 'AREA' ? 'Zona desde una geocerca' : 'Zona por comunas'}
        onCerrar={() => setEditando(null)}
      >
        {editando && <FormularioZona key={editando.zona?.id ?? editando.tipo} zona={editando.zona} tipo={editando.tipo} onCerrar={() => setEditando(null)} />}
      </Dialogo>
      <Dialogo abierto={porBorrar !== null} titulo="Quitar zona" onCerrar={() => setPorBorrar(null)}>
        <div className={t.cuerpoDialogo}>
          <p>¿Quitar «{porBorrar?.nombre}» del borrador? Si un precio fijo la usa, no se podrá quitar hasta cambiarlo.</p>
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
