/**
 * CC-28 (HU-84, pulido): pestaña «Reglas». Se revisan de arriba abajo y gana la primera que aplica; la general
 * va siempre al final. Las inactivas se ven apagadas y no cuentan. Debajo, el Calendario (feriados propios).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import panel from '../componentes/panel.module.css';
import { Aviso } from '../componentes/Aviso';
import { claseBoton } from '../diseno/clases';
import { Icono } from '../diseno/Icono';
import { MenuAcciones } from '../diseno/MenuAcciones';
import { Insignia } from '../diseno/Tarjeta';
import { Tooltip } from '../diseno/Tooltip';
import { Esqueleto } from '../flota/componentes/comunes';
import { useCategorias, useComunas, useGuardar, useLista, useReordenar, type Regla } from './api';
import { useAutoguardado } from './autoguardado';
import { Calendario } from './Calendario';
import { mensajeDeError } from './errores';
import { Simulador } from './Simulador';
import { cobraEnTexto, condicionEnTexto, condiciones, estadoRegla, type Nombres } from './textos';
import { viajeDeRegla, type Prueba } from './viajeDePrueba';
import t from './tarifas.module.css';

interface PropsTarjeta {
  regla: Regla;
  /** Posición entre las activas (las inactivas no cuentan). */
  numero: number | null;
  nombres: Nombres;
  anterior?: Regla;
  siguiente?: Regla;
  mover?: (regla: Regla, delta: -1 | 1) => void;
  moviendo: boolean;
  probar: (regla: Regla) => void;
}

function TarjetaRegla({ regla, numero, nombres, anterior, siguiente, mover, moviendo, probar }: PropsTarjeta) {
  const guardar = useGuardar('reglas');
  const { guardar: autoguardar } = useAutoguardado();
  const estado = estadoRegla(regla);
  const lista = condiciones(regla.condiciones);
  const nombre = regla.es_general ? 'la regla general' : `«${regla.nombre}»`;

  function duplicar() {
    void autoguardar(() =>
      guardar.mutateAsync({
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
      }),
    );
  }

  const opciones = [
    ...(regla.es_general
      ? []
      : [
          { texto: 'Duplicar', onSeleccionar: duplicar },
          {
            texto: regla.activa ? 'Desactivar' : 'Activar',
            onSeleccionar: () => void autoguardar(() => guardar.mutateAsync({ id: regla.id, activa: !regla.activa })),
          },
        ]),
    { texto: 'Probar este viaje', onSeleccionar: () => probar(regla) },
  ];

  return (
    <li className={t.tarjeta} data-inactiva={!regla.activa || undefined} data-general={regla.es_general || undefined}>
      <span className={t.numero} aria-hidden="true">
        {regla.es_general ? '∞' : (numero ?? '–')}
      </span>
      <div>
        <h3>
          {regla.es_general ? 'Regla general' : regla.nombre}
          {numero !== null && !regla.es_general && <span className="solo-lector">, se revisa en el lugar {numero}</span>}
          {regla.nombre_publico && regla.nombre_publico !== regla.nombre ? (
            <span className={panel.secundario}>El pasajero ve: {regla.nombre_publico}</span>
          ) : null}
        </h3>
        <div className={t.insignias}>
          {regla.es_general ? (
            <Insignia tono="info">Se usa cuando ninguna otra aplica</Insignia>
          ) : (
            <Insignia tono={regla.activa ? estado.tono : 'neutra'}>{regla.activa ? estado.texto : 'Inactiva: no cuenta'}</Insignia>
          )}
          {regla.pasa_sobre_precios_fijos && <Insignia tono="revision">Tiene prioridad sobre los precios por ruta</Insignia>}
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
        {mover && anterior && (
          <Tooltip texto={`Se revisará antes que «${anterior.nombre}»`}>
            {(props) => (
              <button type="button" id={`antes-${regla.id}`} className={t.botonOrden} disabled={moviendo} onClick={() => mover(regla, -1)} {...props}>
                ↑ Antes<span className="solo-lector"> que {anterior.nombre}: mover {regla.nombre}</span>
              </button>
            )}
          </Tooltip>
        )}
        {mover && siguiente && (
          <Tooltip texto={`Se revisará después que «${siguiente.nombre}»`}>
            {(props) => (
              <button type="button" id={`despues-${regla.id}`} className={t.botonOrden} disabled={moviendo} onClick={() => mover(regla, 1)} {...props}>
                ↓ Después<span className="solo-lector"> de {siguiente.nombre}: mover {regla.nombre}</span>
              </button>
            )}
          </Tooltip>
        )}
        <Link className={claseBoton('secundario', false, 'panel')} to={`reglas/${regla.id}`} aria-label={`Editar ${nombre}`}>
          Editar
        </Link>
        <MenuAcciones etiqueta={`Más acciones de ${nombre}`} opciones={opciones} />
      </div>
    </li>
  );
}

export function Reglas() {
  const lista = useLista('reglas');
  const reordenar = useReordenar();
  const comunas = useComunas();
  const categorias = useCategorias();
  const enfocar = useRef<string | null>(null);
  const encabezado = useRef<HTMLHeadingElement>(null);
  const [movida, setMovida] = useState<string | null>(null);
  const [prueba, setPrueba] = useState<Prueba | null>(null);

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
  const activas = normales.filter((r) => r.activa);
  const numeroDe = (regla: Regla) => (regla.activa ? activas.indexOf(regla) + 1 : null);

  // El foco sigue al botón que se usó, ya en la nueva posición (teclado); si ya no existe, va al título.
  useEffect(() => {
    if (!enfocar.current || reordenar.isPending) return;
    const boton = document.getElementById(enfocar.current) as HTMLButtonElement | null;
    if (boton && !boton.disabled) boton.focus();
    else encabezado.current?.focus();
    enfocar.current = null;
  }, [reordenar.isPending, lista.data]);

  function mover(regla: Regla, delta: -1 | 1) {
    const ids = normales.map((r) => r.id);
    const i = ids.indexOf(regla.id);
    const otra = normales[i + delta];
    [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]];
    enfocar.current = `${delta === -1 ? 'antes' : 'despues'}-${regla.id}`;
    reordenar.mutate(ids, {
      onSuccess: () => setMovida(`«${regla.nombre}» ahora se revisa ${delta === -1 ? 'antes' : 'después'} que «${otra.nombre}».`),
    });
  }

  const probar = (regla: Regla) => setPrueba(viajeDeRegla(regla, Date.now()));

  return (
    <div className={t.conLateral}>
      <div className={t.columna}>
        <div className={t.barra}>
          <h2 ref={encabezado} tabIndex={-1}>
            Reglas en orden
          </h2>
          <Link className={claseBoton('principal', false, 'panel')} to="reglas/nueva">
            <Icono nombre="mas" /> Agregar regla
          </Link>
        </div>
        <p className={t.ayuda}>Se revisan de arriba abajo; pon arriba lo más específico. Gana la primera que aplica.</p>
        <p className="solo-lector" role="status">
          {movida ?? ''}
        </p>
        {movida && <Aviso>{movida}</Aviso>}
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
                    numero={numeroDe(regla)}
                    nombres={nombres}
                    anterior={normales[i - 1]}
                    siguiente={normales[i + 1]}
                    mover={mover}
                    moviendo={reordenar.isPending}
                    probar={probar}
                  />
                ))}
              </ol>
            )}
            {general && (
              <ul className={t.lista} aria-label="Regla general">
                <TarjetaRegla regla={general} numero={null} nombres={nombres} moviendo={false} probar={probar} />
              </ul>
            )}
          </>
        )}
        <Calendario />
      </div>
      <Simulador prueba={prueba} />
    </div>
  );
}
