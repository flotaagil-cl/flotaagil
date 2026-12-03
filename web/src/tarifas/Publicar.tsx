/** CC-28 (HU-84): «Revisar y publicar» y el historial de versiones. */

import { useState } from 'react';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Dialogo } from '../diseno/Dialogo';
import { Segmentado } from '../diseno/Segmentado';
import { Insignia } from '../diseno/Tarjeta';
import { CampoFechaHora } from '../formularios/CampoFechaHora';
import { Campo } from '../formularios/Campo';
import { aIso, instanteDeCampo, type ValorFechaHora } from '../hora/hora';
import { useCancelarProgramada, usePublicar, useRevision, useVersiones, type ResumenTarifas, type Revision } from './api';
import { mensajeDeError } from './errores';
import { fechaHora } from './textos';
import t from './tarifas.module.css';

const NOMBRES_CAMBIOS: Record<keyof Revision['cambios'], string> = {
  precios_fijos: 'Precios por ruta',
  reglas: 'Reglas',
  recargos: 'Recargos',
  zonas: 'Zonas',
  porticos: 'Pórticos',
};

type Cambios = Record<string, { agregados: number; quitados: number; cambiados: number } | undefined>;

function ListaDeCambios({ cambios }: { cambios: Cambios }) {
  const filas = Object.entries(NOMBRES_CAMBIOS)
    .map(([clave, nombre]) => ({ nombre, c: cambios[clave] }))
    .filter(({ c }) => c && c.agregados + c.quitados + c.cambiados > 0);
  if (!filas.length) return <p className={t.ayuda}>Sin cambios en precios, reglas, recargos, zonas ni pórticos.</p>;
  return (
    <ul className={t.mensajes}>
      {filas.map(({ nombre, c }) => (
        <li key={nombre}>
          {nombre}:{' '}
          {[
            c!.agregados && `${c!.agregados} ${c!.agregados === 1 ? 'nuevo' : 'nuevos'}`,
            c!.cambiados && `${c!.cambiados} ${c!.cambiados === 1 ? 'cambiado' : 'cambiados'}`,
            c!.quitados && `${c!.quitados} ${c!.quitados === 1 ? 'quitado' : 'quitados'}`,
          ]
            .filter(Boolean)
            .join(', ')}
        </li>
      ))}
    </ul>
  );
}

export function DialogoPublicar({ abierto, onCerrar }: { abierto: boolean; onCerrar: () => void }) {
  const revision = useRevision(abierto);
  const publicar = usePublicar();
  const [cuando, setCuando] = useState<'ahora' | 'programar'>('ahora');
  const [fecha, setFecha] = useState<ValorFechaHora>({ pared: '', ocurrencia: 'primera' });
  const [nota, setNota] = useState('');
  const [errorFecha, setErrorFecha] = useState<string>();
  const [listo, setListo] = useState<string | null>(null);

  function cerrar() {
    publicar.reset();
    setListo(null);
    setErrorFecha(undefined);
    onCerrar();
  }

  function confirmar() {
    let vigenteDesde: string | null = null;
    if (cuando === 'programar') {
      const instante = instanteDeCampo(fecha);
      if (!instante.ok) {
        setErrorFecha(fecha.pared ? instante.mensaje : 'Indica la fecha y hora.');
        return;
      }
      vigenteDesde = aIso(instante.instante);
    }
    setErrorFecha(undefined);
    publicar.mutate(
      { vigente_desde: vigenteDesde, nota: nota.trim() },
      {
        onSuccess: (resumen: ResumenTarifas) =>
          setListo(
            resumen.programada
              ? `La versión ${resumen.programada.numero} rige desde ${fechaHora(resumen.programada.vigente_desde)}.`
              : `La versión ${resumen.vigente?.numero ?? ''} ya está vigente.`,
          ),
      },
    );
  }

  const datos = revision.data;
  return (
    <Dialogo abierto={abierto} titulo="Revisar y publicar" ancho="amplio" onCerrar={cerrar}>
      <div className={t.cuerpoDialogo}>
        {listo ? (
          <Aviso>{listo}</Aviso>
        ) : revision.isPending ? (
          <p>Revisando el borrador…</p>
        ) : revision.isError ? (
          <Aviso tipo="error">{mensajeDeError(revision.error)}</Aviso>
        ) : (
          <>
            <section aria-labelledby="cambios-titulo">
              <h3 id="cambios-titulo">Cambios contra la vigente</h3>
              <ListaDeCambios cambios={datos!.cambios as unknown as Cambios} />
            </section>
            {datos!.errores.length > 0 && (
              <section aria-labelledby="errores-titulo">
                <h3 id="errores-titulo">
                  <Insignia tono="peligro">
                    {datos!.errores.length} {datos!.errores.length === 1 ? 'error impide' : 'errores impiden'} publicar
                  </Insignia>
                </h3>
                <ul className={`${t.mensajes} ${t.errores}`}>
                  {datos!.errores.map((e, i) => (
                    <li key={i}>
                      <strong>{e.donde}:</strong> {e.mensaje}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {datos!.avisos.length > 0 && (
              <section aria-labelledby="avisos-titulo">
                <h3 id="avisos-titulo">
                  <Insignia tono="revision">
                    {datos!.avisos.length} {datos!.avisos.length === 1 ? 'aviso' : 'avisos'}
                  </Insignia>
                </h3>
                <ul className={t.mensajes}>
                  {datos!.avisos.map((e, i) => (
                    <li key={i}>
                      <strong>{e.donde}:</strong> {e.mensaje}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <Segmentado
              etiqueta="¿Cuándo rige?"
              forma="pastillas"
              valor={cuando}
              onCambiar={setCuando}
              opciones={[
                { valor: 'ahora', texto: 'Publicar ahora' },
                { valor: 'programar', texto: 'Programar' },
              ]}
            />
            {cuando === 'programar' && (
              <CampoFechaHora etiqueta="Desde" nombre="vigente_desde" valor={fecha} alCambiar={setFecha} error={errorFecha} />
            )}
            <Campo etiqueta="Nota interna (opcional)" ayuda="Por ejemplo, «Alza de marzo».">
              {(control) => <input {...control} maxLength={200} value={nota} onChange={(e) => setNota(e.target.value)} />}
            </Campo>
            <p className={t.ayuda}>Los viajes ya confirmados no cambian: guardaron su precio al confirmarse.</p>
            {publicar.isError && <Aviso tipo="error">{mensajeDeError(publicar.error)}</Aviso>}
          </>
        )}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={cerrar}>
          {listo ? 'Cerrar' : 'Cancelar'}
        </Boton>
        {!listo && (
          <Boton onClick={confirmar} cargando={publicar.isPending} disabled={!datos?.puede_publicar || datos.errores.length > 0}>
            {cuando === 'ahora' ? 'Publicar ahora' : 'Programar'}
          </Boton>
        )}
      </div>
    </Dialogo>
  );
}

export function DialogoHistorial({ abierto, onCerrar, resumen }: { abierto: boolean; onCerrar: () => void; resumen?: ResumenTarifas }) {
  const versiones = useVersiones(abierto);
  const cancelar = useCancelarProgramada();
  const ESTADOS = { VIGENTE: 'Vigente', PROGRAMADA: 'Programada', ARCHIVADA: 'Archivada', BORRADOR: 'Borrador' } as const;
  return (
    <Dialogo abierto={abierto} titulo="Historial de versiones" onCerrar={onCerrar}>
      <div className={t.cuerpoDialogo}>
        {versiones.isPending ? (
          <p>Cargando versiones…</p>
        ) : versiones.isError ? (
          <Aviso tipo="error">{mensajeDeError(versiones.error)}</Aviso>
        ) : versiones.data.length === 0 ? (
          <p>Aún no hay versiones publicadas.</p>
        ) : (
          <ol className={t.lista}>
            {versiones.data.map((v) => (
              <li key={v.id} className={t.lateral}>
                <h3>
                  Versión {v.numero}{' '}
                  <Insignia tono={v.estado === 'VIGENTE' ? 'ok' : v.estado === 'PROGRAMADA' ? 'revision' : 'neutra'}>
                    {ESTADOS[v.estado]}
                  </Insignia>
                </h3>
                <p className={t.ayuda}>
                  {v.vigente_desde ? `Desde ${fechaHora(v.vigente_desde)}` : 'Sin publicar'}
                  {v.publicada_por ? ` · publicó ${v.publicada_por}` : ''}
                  {v.nota ? ` · ${v.nota}` : ''}
                </p>
                <ListaDeCambios cambios={v.cambios as unknown as Cambios} />
                {v.estado === 'PROGRAMADA' && resumen?.puede_publicar && (
                  <div>
                    <Boton variante="secundario" onClick={() => cancelar.mutate()} cargando={cancelar.isPending}>
                      Cancelar la programación
                    </Boton>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {cancelar.isError && <Aviso tipo="error">{mensajeDeError(cancelar.error)}</Aviso>}
      </div>
    </Dialogo>
  );
}
