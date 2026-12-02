import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Aviso } from '../componentes/Aviso';
import panel from '../componentes/panel.module.css';
import { Icono } from '../diseno/Icono';
import { Campo } from '../formularios/Campo';
import { formatearFechaHora } from '../hora/hora';
import { useVerComprobante } from '../reservas/precio/api';
import { mensajeDeErrorApi } from '../reservas/errores';
import { useCerrarCaja, type CierreCaja, type TurnoPorCerrar } from './api';
import caja from './caja.module.css';

const pesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const MAXIMO = 200;

type Ajuste = TurnoPorCerrar['tarifa']['ajustes_detalle'][number];

function VerComprobante({ ajuste }: { ajuste: Ajuste }) {
  const ver = useVerComprobante(ajuste.viaje);
  return (
    <button type="button" className={caja.botonLimpiar} onClick={() => ver.mutate(ajuste.linea)} aria-label={`Ver la foto del comprobante del viaje #${ajuste.viaje}`}>
      Ver foto
    </button>
  );
}

const conSigno = (monto: number) => `${monto > 0 ? '+' : monto < 0 ? '−' : ''}${pesos.format(Math.abs(monto))}`;

/** CC-28 (HU-87): el turno contra la tarifa, para el diálogo. */
function ContraLaTarifa({ tarifa }: { tarifa: TurnoPorCerrar['tarifa'] }) {
  return (
    <section className={caja.contraTarifa} aria-labelledby="titulo-contra-tarifa">
      <h3 id="titulo-contra-tarifa">Contra la tarifa ({tarifa.con_tarifa} {tarifa.con_tarifa === 1 ? 'viaje' : 'viajes'})</h3>
      <dl className={caja.desglose}>
        <div>
          <dt>Según tarifa</dt>
          <dd>{pesos.format(tarifa.segun_tarifa)}</dd>
        </div>
        <div>
          <dt>Peajes que pagaron los pasajeros</dt>
          <dd>{pesos.format(tarifa.peajes_pasajero)}</dd>
        </div>
        <div className={caja.desgloseTotal}>
          <dt>Debía cobrar</dt>
          <dd>{pesos.format(tarifa.debia_cobrar)}</dd>
        </div>
        <div>
          <dt>Cobrado</dt>
          <dd>{pesos.format(tarifa.cobrado_con_tarifa)}</dd>
        </div>
        <div>
          <dt>Ajustes con motivo</dt>
          <dd>{conSigno(tarifa.ajustes)}</dd>
        </div>
        <div data-alerta={tarifa.sin_motivo !== 0 || undefined}>
          <dt>Sin motivo</dt>
          <dd>{conSigno(tarifa.sin_motivo)}</dd>
        </div>
      </dl>
      {tarifa.ajustes_detalle.length > 0 && (
        <ul className={caja.listaAjustes} aria-label="Ajustes del conductor">
          {tarifa.ajustes_detalle.map((a) => (
            <li key={a.linea}>
              <span>
                {/* Pulido de Tarifas: cada ajuste lleva a su viaje (se abre aparte: el cierre queda a medio llenar). */}
                <Link to={`/reservas/${a.viaje}`} target="_blank" rel="noopener">
                  Viaje #{a.viaje}
                </Link>{' '}
                · {a.concepto} · {conSigno(a.monto)}
                {a.aplicado_por === 'DESPACHO' ? ' (despacho)' : ''}
              </span>
              {a.tiene_comprobante ? <VerComprobante ajuste={a} /> : <span className={caja.sinFoto}>Sin foto</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface Props {
  turno: TurnoPorCerrar;
  alCerrar: () => void;
  alTerminar: (cierre: CierreCaja) => void;
}

/** CP-36: el administrador ingresa lo rendido; si no cuadra con lo registrado, explica la diferencia. */
export function DialogoCierreCaja({ turno, alCerrar, alTerminar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const cerrar = useCerrarCaja(turno.id);
  const [rendido, setRendido] = useState('');
  const [observacion, setObservacion] = useState('');
  const [errores, setErrores] = useState<{ rendido?: string; observacion?: string }>({});
  const [falla, setFalla] = useState<string | null>(null);

  useEffect(() => {
    const elemento = dialogo.current;
    if (!elemento || elemento.open) return;
    if (typeof elemento.showModal === 'function') elemento.showModal();
    else elemento.setAttribute('open', '');
    return () => {
      if (typeof elemento.close === 'function') elemento.close();
      else elemento.removeAttribute('open');
    };
  }, []);

  const tarifa = turno.tarifa;
  // CC-28: si la empresa paga los peajes y los descuenta en la caja, el conductor rinde menos.
  const descuento = tarifa.reembolso === 'DESCUENTO_EN_CAJA' ? tarifa.reembolso_peajes : 0;
  const debeRendir = turno.efectivo_registrado - descuento;
  const monto = /^\d{1,8}$/.test(rendido.trim()) ? Number(rendido.trim()) : null;
  const diferencia = monto === null ? null : monto - debeRendir;
  const requiereObservacion = diferencia !== null && diferencia !== 0;

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    const nuevos: typeof errores = {};
    if (monto === null) nuevos.rendido = 'Ingresa el efectivo rendido, en pesos enteros.';
    if (requiereObservacion && !observacion.trim()) {
      nuevos.observacion = 'Explica la diferencia entre lo rendido y lo que debía rendir.';
    }
    setErrores(nuevos);
    if (Object.keys(nuevos).length || monto === null) return;
    setFalla(null);
    try {
      const cierre = await cerrar.mutateAsync({ monto_rendido: monto, ...(observacion.trim() && { observacion: observacion.trim() }) });
      alTerminar(cierre);
    } catch (error) {
      setFalla(mensajeDeErrorApi(error));
    }
  }

  return (
    <dialog
      ref={dialogo}
      className={panel.dialogo}
      aria-labelledby="titulo-cierre-caja"
      onCancel={(evento) => {
        evento.preventDefault();
        if (!cerrar.isPending) alCerrar();
      }}
    >
      <form onSubmit={(evento) => void enviar(evento)} noValidate>
        <h2 id="titulo-cierre-caja">Cerrar la caja del turno de {turno.conductor}</h2>
        <p className={caja.subtituloDialogo}>
          {turno.patente ? <span className={caja.patente}>{turno.patente}</span> : <span>Vehículo sin registrar</span>}
          <span className={caja.rangoTurno}>
            <span className={caja.fechaHora}>{formatearFechaHora(turno.hora_inicio)}</span>
            <span className={caja.conector}>a</span>
            <span className={caja.fechaHora}>{turno.hora_termino ? formatearFechaHora(turno.hora_termino) : '—'}</span>
          </span>
        </p>
        <div className={caja.resumenDialogo}>
          <span className={caja.etiquetaResumen}>Efectivo registrado:</span>
          <strong className={caja.montoResumen}>{pesos.format(turno.efectivo_registrado)}</strong>
          <span className={caja.viajesResumen}>
            en {turno.viajes_finalizados} {turno.viajes_finalizados === 1 ? 'viaje finalizado' : 'viajes finalizados'}.
          </span>
        </div>
        {tarifa.con_tarifa > 0 && <ContraLaTarifa tarifa={tarifa} />}
        <dl className={caja.desglose}>
          <div>
            <dt>Reembolso de peajes</dt>
            <dd>
              {tarifa.reembolso === 'NO_APLICA'
                ? 'No aplica'
                : tarifa.reembolso === 'DESCUENTO_EN_CAJA'
                  ? `−${pesos.format(tarifa.reembolso_peajes)} (se descuenta)`
                  : `${pesos.format(tarifa.reembolso_peajes)} (se paga aparte)`}
            </dd>
          </div>
          <div className={caja.desgloseTotal}>
            <dt>Debe rendir</dt>
            <dd>{pesos.format(debeRendir)}</dd>
          </div>
        </dl>
        {falla && <Aviso tipo="error">{falla}</Aviso>}
        <div className={caja.filaRendicion}>
          <Campo etiqueta="Efectivo rendido (CLP)" error={errores.rendido}>
            {(control) => (
              <input
                {...control}
                name="monto_rendido"
                inputMode="numeric"
                value={rendido}
                onChange={(e) => {
                  const siguiente = e.target.value;
                  setRendido(siguiente);
                  if (errores.rendido || errores.observacion) {
                    setErrores((prev) => ({ ...prev, rendido: undefined, observacion: undefined }));
                  }
                }}
              />
            )}
          </Campo>
          {debeRendir > 0 && (
            <button
              type="button"
              className={caja.botonIgualar}
              onClick={() => {
                setRendido(String(debeRendir));
                setErrores((prev) => ({ ...prev, rendido: undefined, observacion: undefined }));
              }}
              disabled={cerrar.isPending}
            >
              <Icono nombre="check" tamano={14} />
              <span>Igualar lo que debe rendir ({pesos.format(debeRendir)})</span>
            </button>
          )}
        </div>
        {diferencia !== null && (
          <div
            className={caja.diferenciaPill}
            data-estado={diferencia === 0 ? 'ok' : diferencia < 0 ? 'peligro' : 'info'}
            aria-live="polite"
          >
            <Icono nombre={diferencia === 0 ? 'check' : diferencia < 0 ? 'alerta' : 'info'} tamano={16} />
            <span>
              {diferencia === 0
                ? 'Cuadra con lo que debe rendir.'
                : diferencia < 0
                  ? `Faltan ${pesos.format(-diferencia)}.`
                  : `Sobran ${pesos.format(diferencia)}.`}
            </span>
          </div>
        )}
        <Campo etiqueta="Observación" error={errores.observacion}>
          {(control) => (
            <textarea
              {...control}
              name="observacion"
              rows={3}
              maxLength={MAXIMO}
              value={observacion}
              onChange={(e) => {
                setObservacion(e.target.value);
                if (errores.observacion) setErrores((prev) => ({ ...prev, observacion: undefined }));
              }}
            />
          )}
        </Campo>
        {requiereObservacion && (
          <p className={caja.ayudaCampo}>Obligatoria cuando lo rendido no coincide con lo que debe rendir.</p>
        )}
        <div className={panel.acciones}>
          <button type="submit" className={panel.boton} disabled={cerrar.isPending}>
            {cerrar.isPending ? 'Cerrando…' : 'Cerrar caja'}
          </button>
          <button type="button" className={panel.botonSecundario} onClick={alCerrar} disabled={cerrar.isPending}>
            Volver
          </button>
        </div>
      </form>
    </dialog>
  );
}
