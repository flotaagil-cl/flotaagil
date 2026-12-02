/** CC-28 (HU-85): el precio de la reserva en su detalle: estado, origen, desglose, ajustes y precio manual. */

import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import estilos from '../../componentes/panel.module.css';
import { Aviso } from '../../componentes/Aviso';
import { Boton } from '../../diseno/Boton';
import { Dialogo } from '../../diseno/Dialogo';
import { Insignia, type TonoInsignia } from '../../diseno/Tarjeta';
import { Campo } from '../../formularios/Campo';
import { tieneModulo } from '../../rutas/tabla';
import { useSesion } from '../../sesion/SesionProvider';
import { mensajeDeError } from '../../tarifas/errores';
import { leerMonto, pesos } from '../../tarifas/textos';
import type { ViajeDetalle } from '../api';
import { useCotizacion, usePrecioManual, useResolverAjuste, useVerComprobante, type LineaCobro } from './api';
import p from './precio.module.css';

const ESTADOS: Record<string, { texto: string; tono: TonoInsignia }> = {
  FIJA: { texto: 'Precio confirmado', tono: 'ok' },
  ESTIMADA: { texto: 'Estimado', tono: 'info' },
  POR_CALCULAR: { texto: 'Por calcular', tono: 'revision' },
};
const ORIGENES: Record<string, string> = { PRECIO_FIJO: 'Precio por ruta', REGLA: 'Regla', GENERAL: 'Regla general', MANUAL: 'Precio manual' };
const QUIEN: Record<string, string> = { SISTEMA: '', DESPACHO: 'despacho', PASAJERO: 'pasajero', CONDUCTOR: 'conductor' };

/** Aprobar o rechazar (con motivo) el ajuste de un conductor. También lo usa la bandeja. */
export function ResolverAjuste({ viaje, linea, compacto = false }: { viaje: number; linea: Pick<LineaCobro, 'id' | 'monto' | 'concepto'>; compacto?: boolean }) {
  const resolver = useResolverAjuste(viaje);
  const [rechazando, setRechazando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState<string>();

  function rechazar(evento: FormEvent) {
    evento.preventDefault();
    if (!motivo.trim()) return setError('Explica por qué se rechaza.');
    resolver.mutate(
      { linea: linea.id, aprobar: false, motivo: motivo.trim() },
      { onSuccess: () => setRechazando(false), onError: (e) => setError(mensajeDeError(e, 'el ajuste')) },
    );
  }

  return (
    <div className={p.acciones}>
      <Boton variante={compacto ? 'secundario' : 'principal'} cargando={resolver.isPending && !rechazando} onClick={() => resolver.mutate({ linea: linea.id, aprobar: true })} aria-label={`Aprobar el ajuste de ${pesos(linea.monto)}`}>
        Aprobar
      </Boton>
      <Boton variante="secundario" onClick={() => setRechazando(true)} aria-label={`Rechazar el ajuste de ${pesos(linea.monto)}`}>
        Rechazar…
      </Boton>
      {resolver.isError && !rechazando && <span role="alert" className={p.error}>{mensajeDeError(resolver.error, 'el ajuste')}</span>}
      <Dialogo abierto={rechazando} titulo="Rechazar el ajuste" onCerrar={() => setRechazando(false)}>
        <form onSubmit={rechazar} noValidate>
          <div className={estilos.formularioDialogo}>
            <p>
              {linea.concepto}: {pesos(linea.monto)}. El conductor verá el motivo y cobrará lo de la tarifa.
            </p>
            <Campo etiqueta="Motivo del rechazo" error={error}>
              {(control) => <input {...control} maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />}
            </Campo>
          </div>
          <div className={p.pieDialogo}>
            <Boton variante="secundario" onClick={() => setRechazando(false)}>
              Cancelar
            </Boton>
            <Boton type="submit" variante="peligro" cargando={resolver.isPending}>
              Rechazar
            </Boton>
          </div>
        </form>
      </Dialogo>
    </div>
  );
}

function PrecioManual({ viaje, abierto, onCerrar }: { viaje: number; abierto: boolean; onCerrar: () => void }) {
  const manual = usePrecioManual(viaje);
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<{ monto?: string; motivo?: string }>({});

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    const valor = leerMonto(monto);
    const locales = { monto: valor === null ? 'Indica un monto entero.' : undefined, motivo: motivo.trim() ? undefined : 'Indica el motivo.' };
    setErrores(locales);
    if (locales.monto || locales.motivo) return;
    manual.mutate({ monto: valor!, motivo: motivo.trim() }, { onSuccess: onCerrar });
  }

  return (
    <Dialogo abierto={abierto} titulo="Fijar el precio a mano" onCerrar={onCerrar}>
      <form onSubmit={enviar} noValidate>
        <div className={estilos.formularioDialogo}>
          <p>Si el precio ya estaba fijo, la diferencia queda como una corrección. Queda en la auditoría.</p>
          <Campo etiqueta="Precio" error={errores.monto}>
            {(control) => <input {...control} inputMode="numeric" value={monto} onChange={(e) => setMonto(e.target.value)} />}
          </Campo>
          <Campo etiqueta="Motivo" error={errores.motivo}>
            {(control) => <input {...control} maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />}
          </Campo>
          {manual.isError && <Aviso tipo="error">{mensajeDeError(manual.error, 'la reserva')}</Aviso>}
        </div>
        <div className={p.pieDialogo}>
          <Boton variante="secundario" onClick={onCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" cargando={manual.isPending}>
            Fijar precio
          </Boton>
        </div>
      </form>
    </Dialogo>
  );
}

export function PrecioDelViaje({ viaje }: { viaje: ViajeDetalle }) {
  const consulta = useCotizacion(viaje.id);
  const comprobante = useVerComprobante(viaje.id);
  const { estado } = useSesion();
  const [manual, setManual] = useState(false);
  const conTarifas = estado.fase === 'autenticada' && tieneModulo(estado.usuario.modulos, 'TARIFAS');
  const terminado = viaje.estado === 'FINALIZADO' || viaje.estado === 'CANCELADO';
  const cotizacion = consulta.data?.cotizacion;

  // Pulido de Tarifas: lo que se cobraría si el despacho aprueba los ajustes en espera.
  const pendiente = (cotizacion?.lineas ?? []).filter((l) => l.estado === 'PENDIENTE_APROBACION').reduce((suma, l) => suma + l.monto, 0);
  return (
    <section className={p.tarjeta} aria-labelledby={`precio-${viaje.id}`}>
      <div className={p.cabecera}>
        <h2 id={`precio-${viaje.id}`}>Precio</h2>
        {cotizacion && <Insignia tono={ESTADOS[cotizacion.estado].tono}>{ESTADOS[cotizacion.estado].texto}</Insignia>}
      </div>
      {consulta.isPending ? (
        <p>Cargando el precio…</p>
      ) : consulta.isError ? (
        <Aviso tipo="error">{mensajeDeError(consulta.error, 'el precio')}</Aviso>
      ) : !cotizacion ? (
        <p className={p.ayuda}>
          Sin tarifa: {viaje.tarifa !== null ? `tarifa acordada ${pesos(viaje.tarifa)}` : 'el conductor ingresa el monto que cobra'}.
        </p>
      ) : (
        <>
          {cotizacion.estado === 'POR_CALCULAR' && (
            <Aviso>
              Sin precio hasta ingresar los km. {cotizacion.por_calcular}
              {viaje.editable && (
                <>
                  {' '}
                  <Link to={`/reservas/${viaje.id}/editar`}>Ingresar los km</Link>
                </>
              )}
            </Aviso>
          )}
          {cotizacion.estado === 'ESTIMADA' && (
            <p className={p.ayuda}>
              {cotizacion.fuente_km === 'GPS' || cotizacion.tarifa_publica
                ? 'Se fija al terminar, con los km recorridos.'
                : 'Se fija al confirmar la reserva.'}
            </p>
          )}
          {cotizacion.origen && (
            <p className={p.ayuda}>
              Sale de: <strong>{ORIGENES[cotizacion.origen] ?? cotizacion.origen}</strong>
              {cotizacion.nombre && cotizacion.nombre !== ORIGENES[cotizacion.origen] ? ` «${cotizacion.nombre}»` : ''}
              {cotizacion.version ? ` · versión ${cotizacion.version}` : ''}
            </p>
          )}
          {cotizacion.lineas.length > 0 && (
            <ul className={p.lineas} aria-label="Desglose">
              {cotizacion.lineas.map((linea) => (
                <li key={linea.id} className={p.linea} data-estado={linea.estado}>
                  <div className={p.concepto}>
                    <span>
                      {linea.concepto}
                      {linea.cantidad && linea.cantidad > 1 ? ` × ${linea.cantidad}` : ''}
                    </span>
                    {QUIEN[linea.aplicado_por ?? 'SISTEMA'] && <span className={p.quien}>por {QUIEN[linea.aplicado_por ?? 'SISTEMA']}</span>}
                    {linea.estado === 'PENDIENTE_APROBACION' && <Insignia tono="revision">Espera aprobación</Insignia>}
                    {linea.estado === 'RECHAZADO' && <Insignia tono="peligro">Rechazado{linea.motivo_resolucion ? `: ${linea.motivo_resolucion}` : ''}</Insignia>}
                    {linea.tiene_comprobante && (
                      <button type="button" className={p.enlace} onClick={() => comprobante.mutate(linea.id)}>
                        Ver comprobante
                      </button>
                    )}
                  </div>
                  <span className={p.monto}>{pesos(linea.monto)}</span>
                  {linea.estado === 'PENDIENTE_APROBACION' && <ResolverAjuste viaje={viaje.id} linea={linea} compacto />}
                </li>
              ))}
            </ul>
          )}
          <p className={p.total}>
            <span>{cotizacion.estado === 'FIJA' ? 'A cobrar' : 'Por ahora'}</span>
            <strong>{cotizacion.estado === 'POR_CALCULAR' ? 'Sin precio hasta ingresar los km' : pesos(cotizacion.cobro_esperado)}</strong>
          </p>
          {cotizacion.estado !== 'POR_CALCULAR' && pendiente !== 0 && (
            <p className={p.siSeAprueba}>
              A cobrar {pesos(cotizacion.cobro_esperado)} · {pesos(cotizacion.cobro_esperado + pendiente)} si se aprueba el ajuste
            </p>
          )}
          {comprobante.isError && <Aviso tipo="error">{mensajeDeError(comprobante.error, 'el comprobante')}</Aviso>}
        </>
      )}
      {conTarifas && !terminado && (
        <div>
          <Boton variante="secundario" onClick={() => setManual(true)}>
            Fijar precio a mano…
          </Boton>
        </div>
      )}
      <PrecioManual viaje={viaje.id} abierto={manual} onCerrar={() => setManual(false)} />
    </section>
  );
}
