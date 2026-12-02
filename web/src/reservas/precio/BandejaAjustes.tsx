/** CC-28 (HU-85, DC-98): ajustes de conductores y peajes sobre el tope que esperan la aprobación del despacho. */

import { Link } from 'react-router';
import estilos from '../../componentes/panel.module.css';
import { Aviso } from '../../componentes/Aviso';
import { Celda, Esqueleto } from '../../flota/componentes/comunes';
import { formatearFechaHora } from '../../hora/hora';
import { mensajeDeError } from '../../tarifas/errores';
import { pesos } from '../../tarifas/textos';
import { useAjustesPendientes, useVerComprobante, type AjustePendiente } from './api';
import { ResolverAjuste } from './PrecioDelViaje';
import p from './precio.module.css';

function VerComprobante({ ajuste }: { ajuste: AjustePendiente }) {
  const comprobante = useVerComprobante(ajuste.viaje);
  return (
    <button type="button" className={p.enlace} onClick={() => comprobante.mutate(ajuste.id)}>
      Ver comprobante
    </button>
  );
}

export function BandejaAjustes() {
  const lista = useAjustesPendientes();
  return (
    <section>
      <nav aria-label="Ruta de migas">
        <p className={p.ayuda}>
          <Link to="/reservas">Reservas</Link> › Ajustes por aprobar
        </p>
      </nav>
      <h1>Ajustes por aprobar</h1>
      <p className={p.ayuda}>
        Montos que un conductor cobró sobre el tope de la empresa, o peajes sobre el límite sin aprobación. Si nadie responde a tiempo, el
        conductor finaliza igual y el ajuste queda aquí hasta resolverlo; bloquea el cierre de caja de ese turno.
      </p>
      {lista.isPending ? (
        <Esqueleto etiqueta="Cargando ajustes" columnas={6} />
      ) : lista.isError ? (
        <Aviso tipo="error">{mensajeDeError(lista.error, 'los ajustes')}</Aviso>
      ) : lista.data.length === 0 ? (
        <div className={estilos.vacio}>
          <p>No hay ajustes por aprobar.</p>
        </div>
      ) : (
        <div className={p.contenedorTabla}>
          <table className={estilos.tabla} aria-label="Ajustes por aprobar">
            <thead>
              <tr>
                <th scope="col">Reserva</th>
                <th scope="col">Conductor</th>
                <th scope="col">Motivo</th>
                <th scope="col">Ajuste</th>
                <th scope="col">Tarifa</th>
                <th scope="col">Pedido</th>
                <th scope="col">
                  <span className="solo-lector">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lista.data.map((ajuste) => (
                <tr key={ajuste.id}>
                  <Celda titulo="Reserva">
                    <Link to={`/reservas/${ajuste.viaje}`}>#{ajuste.viaje}</Link>
                  </Celda>
                  <Celda titulo="Conductor">{ajuste.conductor ?? '—'}</Celda>
                  <Celda titulo="Motivo">
                    {ajuste.tipo === 'PEAJE' ? 'Peajes pagados' : (ajuste.motivo ?? ajuste.concepto)}
                    {ajuste.tiene_comprobante && (
                      <>
                        {' '}
                        <VerComprobante ajuste={ajuste} />
                      </>
                    )}
                  </Celda>
                  <Celda titulo="Ajuste">
                    {ajuste.monto > 0 ? '+' : ''}
                    {pesos(ajuste.monto)}
                  </Celda>
                  <Celda titulo="Tarifa">{pesos(ajuste.total_calculado)}</Celda>
                  <Celda titulo="Pedido">{formatearFechaHora(ajuste.creado_en)}</Celda>
                  <Celda titulo="Acciones">
                    <ResolverAjuste viaje={ajuste.viaje} linea={ajuste} compacto />
                  </Celda>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
