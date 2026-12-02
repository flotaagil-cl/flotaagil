/** CC-28 (HU-84): panel «Tarifas». Encabezado con la vigente y el borrador, y las seis pestañas. */

import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Dialogo } from '../diseno/Dialogo';
import { Pestanas } from '../diseno/Pestanas';
import { Insignia } from '../diseno/Tarjeta';
import { useDescartarBorrador, useResumen } from './api';
import { CobroConductor } from './CobroConductor';
import { mensajeDeError } from './errores';
import { Peajes } from './Peajes';
import { PreciosFijos } from './PreciosFijos';
import { DialogoHistorial, DialogoPublicar } from './Publicar';
import { Recargos } from './Recargos';
import { Reglas } from './Reglas';
import { fechaCorta, fechaHora } from './textos';
import { Zonas } from './Zonas';
import t from './tarifas.module.css';

const PESTANAS = [
  { id: 'precios', titulo: 'Precios fijos' },
  { id: 'reglas', titulo: 'Reglas' },
  { id: 'recargos', titulo: 'Recargos' },
  { id: 'zonas', titulo: 'Zonas' },
  { id: 'peajes', titulo: 'Peajes' },
  { id: 'cobro', titulo: 'Cobro del conductor' },
];

const CONTENIDO: Record<string, () => React.JSX.Element> = {
  precios: PreciosFijos,
  reglas: Reglas,
  recargos: Recargos,
  zonas: Zonas,
  peajes: Peajes,
  cobro: CobroConductor,
};

export function Tarifas() {
  const resumen = useResumen();
  const descartar = useDescartarBorrador();
  const [parametros, setParametros] = useSearchParams();
  const [dialogo, setDialogo] = useState<'publicar' | 'historial' | 'descartar' | null>(null);
  const activa = PESTANAS.some((p) => p.id === parametros.get('pestana')) ? parametros.get('pestana')! : 'precios';
  const Contenido = CONTENIDO[activa];
  const datos = resumen.data;

  // En el celular las pestañas se desplazan: la activa queda a la vista.
  useEffect(() => {
    const pestana = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (typeof pestana?.scrollIntoView === 'function') pestana.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activa]);

  return (
    <section>
      <div className={t.encabezado}>
        <div className={t.tituloBloque}>
          <h1>Tarifas</h1>
          <p className={t.subtitulo}>
            Lo que se define aquí calcula el precio de cada reserva y lo que cobra el conductor.{' '}
            {datos?.vigente
              ? `Vigente: versión ${datos.vigente.numero}, desde ${fechaCorta(datos.vigente.vigente_desde)}.`
              : 'Aún no hay una tarifa vigente: los viajes se cobran como hasta ahora.'}
          </p>
          <div className={t.insignias}>
            {datos?.borrador && (
              <Insignia tono="revision">
                Borrador · {datos.borrador.cambios} {datos.borrador.cambios === 1 ? 'cambio' : 'cambios'} sin publicar
              </Insignia>
            )}
            {datos?.programada && <Insignia tono="info">Versión {datos.programada.numero} programada para el {fechaHora(datos.programada.vigente_desde)}</Insignia>}
          </div>
        </div>
        <div className={t.accionesEncabezado}>
          <Boton variante="secundario" onClick={() => setDialogo('historial')}>
            Historial de versiones
          </Boton>
          {datos?.borrador && (
            <Boton variante="texto" onClick={() => setDialogo('descartar')}>
              Descartar borrador
            </Boton>
          )}
          <Boton onClick={() => setDialogo('publicar')} disabled={!datos?.borrador || !datos.puede_publicar}>
            Revisar y publicar
          </Boton>
        </div>
      </div>
      {datos?.borrador && !datos.puede_publicar && <Aviso>Puedes editar el borrador; publicarlo lo hace el administrador.</Aviso>}
      {resumen.isError && <Aviso tipo="error">{mensajeDeError(resumen.error)}</Aviso>}

      <div className={t.conPestanas}>
      <Pestanas
        etiqueta="Secciones de la tarifa"
        pestanas={PESTANAS}
        activa={activa}
        onCambiar={(id) => setParametros({ pestana: id }, { replace: true })}
      >
        <Contenido />
      </Pestanas>
      </div>

      <DialogoPublicar abierto={dialogo === 'publicar'} onCerrar={() => setDialogo(null)} />
      <DialogoHistorial abierto={dialogo === 'historial'} onCerrar={() => setDialogo(null)} resumen={datos} />
      <Dialogo abierto={dialogo === 'descartar'} titulo="Descartar el borrador" onCerrar={() => setDialogo(null)}>
        <div className={t.cuerpoDialogo}>
          <p>Se pierden los {datos?.borrador?.cambios ?? 0} cambios sin publicar. La tarifa vigente no cambia.</p>
          {descartar.isError && <Aviso tipo="error">{mensajeDeError(descartar.error)}</Aviso>}
        </div>
        <div className={t.pieDialogo}>
          <Boton variante="secundario" onClick={() => setDialogo(null)}>
            Cancelar
          </Boton>
          <Boton variante="peligro" cargando={descartar.isPending} onClick={() => descartar.mutate(undefined, { onSuccess: () => setDialogo(null) })}>
            Descartar
          </Boton>
        </div>
      </Dialogo>
    </section>
  );
}
