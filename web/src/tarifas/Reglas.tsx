/** CC-28 (HU-84): pestaña «Reglas». El orden importa: gana la primera que calza; la general va siempre al final. */

import { useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Icono } from '../diseno/Icono';
import { Insignia } from '../diseno/Tarjeta';
import { Esqueleto } from '../flota/componentes/comunes';
import { useCategorias, useComunas, useGuardar, useLista, useReordenar, useRevision, type Regla } from './api';
import { mensajeDeError } from './errores';
import { Simulador } from './Simulador';
import { cobraEnTexto, condicionEnTexto, condiciones, estadoRegla, type Nombres } from './textos';
import t from './tarifas.module.css';

function TarjetaRegla({
  regla,
  numero,
  nombres,
  primera,
  ultima,
  mover,
  moviendo,
}: {
  regla: Regla;
  numero: number;
  nombres: Nombres;
  primera: boolean;
  ultima: boolean;
  mover?: (id: number, delta: -1 | 1) => void;
  moviendo: boolean;
}) {
  const guardar = useGuardar('reglas');
  const estado = estadoRegla(regla);
  const lista = condiciones(regla.condiciones);

  function duplicar() {
    guardar.mutate({
      nombre: `Copia de ${regla.nombre}`.slice(0, 80),
      nombre_publico: regla.nombre_publico,
      activa: false,
      pasa_sobre_precios_fijos: regla.pasa_sobre_precios_fijos,
      vigente_desde: regla.vigente_desde,
      vigente_hasta: regla.vigente_hasta,
      condiciones: regla.condiciones,
      formula: regla.formula,
      parametros: regla.parametros,
      minimo: regla.minimo,
      maximo: regla.maximo,
      redondeo: regla.redondeo,
      descuento_tipo: regla.descuento_tipo,
      descuento_valor: regla.descuento_valor,
      recargos: regla.recargos,
    });
  }

  return (
    <li className={t.tarjeta} data-inactiva={!regla.activa} data-general={regla.es_general}>
      <span className={t.numero} aria-hidden="true">
        {regla.es_general ? '∞' : numero}
      </span>
      <div>
        <h3>
          {regla.es_general ? 'Regla general' : `${numero}. ${regla.nombre}`}
          {regla.nombre_publico && regla.nombre_publico !== regla.nombre ? (
            <span className={panel.secundario}>El pasajero ve: {regla.nombre_publico}</span>
          ) : null}
        </h3>
        <div className={t.insignias}>
          {regla.es_general ? <Insignia tono="info">Se usa cuando ninguna otra calza</Insignia> : <Insignia tono={estado.tono}>{estado.texto}</Insignia>}
          {regla.pasa_sobre_precios_fijos && <Insignia tono="revision">Pasa por encima de los precios fijos</Insignia>}
        </div>
        {lista.length > 0 && (
          <ul className={t.chips} aria-label="Cuándo se usa">
            {lista.map((c, i) => (
              <li key={i} className={t.chip}>
                {condicionEnTexto(c, nombres)}
              </li>
            ))}
          </ul>
        )}
        <p className={t.cobra}>
          <strong>Cobra:</strong> {cobraEnTexto(regla)}
        </p>
        {guardar.isError && <Aviso tipo="error">{mensajeDeError(guardar.error)}</Aviso>}
      </div>
      <div className={t.accionesFila}>
        {mover && (
          <>
            <button
              type="button"
              id={`subir-${regla.id}`}
              className={t.botonIcono}
              aria-label={`Subir ${regla.nombre}`}
              disabled={primera || moviendo}
              onClick={() => mover(regla.id, -1)}
            >
              <Icono nombre="arriba" />
            </button>
            <button
              type="button"
              id={`bajar-${regla.id}`}
              className={t.botonIcono}
              aria-label={`Bajar ${regla.nombre}`}
              disabled={ultima || moviendo}
              onClick={() => mover(regla.id, 1)}
            >
              <Icono nombre="abajo" />
            </button>
          </>
        )}
        <Link className={panel.botonSecundario} to={`reglas/${regla.id}`} aria-label={`Editar ${regla.es_general ? 'la regla general' : regla.nombre}`}>
          Editar
        </Link>
        {!regla.es_general && (
          <>
            <Boton variante="secundario" onClick={duplicar} cargando={guardar.isPending} aria-label={`Duplicar ${regla.nombre}`}>
              Duplicar
            </Boton>
            <Boton
              variante="secundario"
              onClick={() => guardar.mutate({ id: regla.id, activa: !regla.activa })}
              aria-label={`${regla.activa ? 'Desactivar' : 'Activar'} ${regla.nombre}`}
            >
              {regla.activa ? 'Desactivar' : 'Activar'}
            </Boton>
          </>
        )}
      </div>
    </li>
  );
}

export function Reglas() {
  const lista = useLista('reglas');
  const revision = useRevision(true);
  const reordenar = useReordenar();
  const comunas = useComunas();
  const categorias = useCategorias();
  const enfocar = useRef<string | null>(null);
  const encabezado = useRef<HTMLHeadingElement>(null);

  const nombres: Nombres = useMemo(
    () => ({
      comunas: new Map((comunas.data ?? []).map((c) => [c.codigo, c.nombre])),
      categorias: new Map((categorias.data ?? []).map((c) => [c.id, c.nombre])),
    }),
    [comunas.data, categorias.data],
  );
  const ordenadas = useMemo(() => [...(lista.data ?? [])].sort((a, b) => a.orden - b.orden), [lista.data]);
  const normales = ordenadas.filter((r) => !r.es_general);
  const general = ordenadas.find((r) => r.es_general);
  const avisos = (revision.data?.avisos ?? []).filter((a) => a.donde.startsWith('Regla'));
  const errores = (revision.data?.errores ?? []).filter((a) => a.donde.startsWith('Regla'));

  // El foco sigue al botón que se usó, ya en la nueva posición (teclado).
  useEffect(() => {
    if (!enfocar.current || reordenar.isPending) return;
    const boton = document.getElementById(enfocar.current) as HTMLButtonElement | null;
    if (boton && !boton.disabled) boton.focus();
    else encabezado.current?.focus();
    enfocar.current = null;
  }, [reordenar.isPending, lista.data]);

  function mover(id: number, delta: -1 | 1) {
    const ids = normales.map((r) => r.id);
    const i = ids.indexOf(id);
    [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]];
    enfocar.current = `${delta === -1 ? 'subir' : 'bajar'}-${id}`;
    reordenar.mutate(ids);
  }

  return (
    <div className={t.conLateral}>
      <div className={t.columna}>
        {[...errores, ...avisos].map((a) => (
          <Aviso key={`${a.donde}${a.mensaje}`} tipo={errores.includes(a) ? 'error' : 'info'}>
            {a.donde}: {a.mensaje}
          </Aviso>
        ))}
        <div className={t.barra}>
          <h2 ref={encabezado} tabIndex={-1}>
            Reglas en orden
          </h2>
          <Link className={panel.boton} to="reglas/nueva">
            <Icono nombre="mas" /> Agregar regla
          </Link>
        </div>
        <p className={t.ayuda}>Gana la primera regla que calza con el viaje. Usa Subir y Bajar para cambiar el orden.</p>
        {reordenar.isError && <Aviso tipo="error">{mensajeDeError(reordenar.error)}</Aviso>}
        {lista.isPending ? (
          <Esqueleto etiqueta="Cargando reglas" columnas={1} />
        ) : lista.isError ? (
          <Aviso tipo="error">{mensajeDeError(lista.error, 'las reglas')}</Aviso>
        ) : (
          <>
            {normales.length === 0 ? (
              <div className={panel.vacio}>
                <p>Aún no hay reglas: todo se cobra con la regla general.</p>
              </div>
            ) : (
              <ol className={t.lista} aria-label="Reglas" aria-busy={reordenar.isPending || undefined}>
                {normales.map((regla, i) => (
                  <TarjetaRegla
                    key={regla.id}
                    regla={regla}
                    numero={i + 1}
                    nombres={nombres}
                    primera={i === 0}
                    ultima={i === normales.length - 1}
                    mover={mover}
                    moviendo={reordenar.isPending}
                  />
                ))}
              </ol>
            )}
            {general && (
              <ul className={t.lista} aria-label="Regla general">
                <TarjetaRegla regla={general} numero={normales.length + 1} nombres={nombres} primera ultima moviendo={false} />
              </ul>
            )}
          </>
        )}
      </div>
      <Simulador />
    </div>
  );
}
