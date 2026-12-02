/**
 * CC-28 (HU-86): el cobro al finalizar. Muestra lo que corresponde cobrar con su desglose (RN-21) y aplica la
 * política de la empresa: sin ajuste, con motivo (sobre el tope espera la aprobación del despacho, DC-98) o libre.
 * Suma los recargos del conductor y los peajes de costo real con la foto del comprobante (DC-100). Con los km del
 * GPS el precio se calcula al llegar («Calcular precio final»).
 */

import { useState } from 'react';
import { Icono } from '../componentes/Icono';
import { conCantidad, conMonto, entero, evaluarCobro, ORIGENES, type Cobro, type Extra, type ServicioCobro } from '../conductor/cobro';

import { fechaYHora, pesos } from '../hora';

interface Props {
  cobro: Cobro;
  monto: number | null;
  motivo: string;
  setMotivo: (motivo: string) => void;
  extras: Extra[];
  setExtras: (extras: Extra[]) => void;
  peajes: string;
  setPeajes: (peajes: string) => void;
  comprobante: string | null;
  setComprobante: (ruta: string | null) => void;
  servicio?: ServicioCobro;
  alCambiarCobro: (cobro: Cobro) => void;
  usarMonto: (monto: number) => void;
}

export function CobroDelViaje({
  cobro,
  monto,
  motivo,
  setMotivo,
  extras,
  setExtras,
  peajes,
  setPeajes,
  comprobante,
  setComprobante,
  servicio,
  alCambiarCobro,
  usarMonto,
}: Props) {
  const [calculando, setCalculando] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [falla, setFalla] = useState<string | null>(null);
  const estado = evaluarCobro(cobro, monto, motivo, extras, peajes, comprobante);
  const distinto = monto !== null && monto !== estado.debe && cobro.estado !== 'POR_CALCULAR';
  const pendiente = cobro.ajuste_pendiente;

  async function calcular() {
    if (!servicio) return;
    setCalculando(true);
    setFalla(null);
    const resultado = await servicio.calcularPrecioFinal();
    setCalculando(false);
    if (typeof resultado === 'string') setFalla(resultado);
    else if (resultado) {
      alCambiarCobro(resultado);
      if (resultado.estado === 'FIJA') usarMonto(resultado.cobro_esperado);
    }
  }

  async function subir(archivo: File | undefined) {
    if (!archivo || !servicio) return;
    setSubiendo(true);
    setFalla(null);
    try {
      setComprobante(await servicio.subirFoto(archivo));
    } catch (error) {
      setFalla(error instanceof Error ? error.message : 'No se pudo subir la foto.');
    } finally {
      setSubiendo(false);
    }
  }

  function cambiarExtra(recargo: number, cambio: Partial<Extra> | null) {
    const sin = extras.filter((e) => e.recargo !== recargo);
    setExtras(cambio === null ? sin : [...sin, { recargo, ...cambio }]);
  }

  return (
    <section className="cobro" aria-labelledby="cobro-titulo">
      <div className="cobro-cabecera">
        <h3 id="cobro-titulo">{cobro.estado === 'POR_CALCULAR' ? 'Precio por calcular' : cobro.al_terminar ? 'Precio estimado' : 'A cobrar'}</h3>
        {cobro.estado !== 'POR_CALCULAR' && !cobro.al_terminar && <strong className="cobro-total cobro-total-grande">{pesos(estado.debe)}</strong>}
      </div>
      {cobro.origen && !cobro.al_terminar && (
        <p className="secundario">
          {/* El nombre de una ruta ya dice «Precio por ruta …»: no se repite el origen. */}
          {cobro.nombre?.startsWith('Precio') ? cobro.nombre : (ORIGENES[cobro.origen] ?? cobro.origen)}
          {cobro.nombre && !cobro.nombre.startsWith('Precio') && cobro.origen !== 'GENERAL' && cobro.nombre !== ORIGENES[cobro.origen] ? ` · ${cobro.nombre}` : ''}
        </p>
      )}

      {cobro.al_terminar && (
        <div className="cobro-gps">
          <p className="secundario">
            {cobro.tarifa ? `Tarifa: ${cobro.tarifa}. ` : ''}El precio se calcula con los km recorridos. Al llegar al destino, calcúlalo y cobra ese monto.
          </p>
          <button className="principal secundaria" type="button" disabled={calculando || !servicio} onClick={() => void calcular()}>
            <Icono nombre="ubicacion" tamano={18} />
            <span>{calculando ? 'Calculando…' : 'Calcular precio final'}</span>
          </button>
        </div>
      )}

      {cobro.estado === 'POR_CALCULAR' && (
        <p className="aviso alerta-bloque alerta-compacta">
          <Icono nombre="alerta" tamano={16} />
          <span>{cobro.por_calcular ?? 'Faltan los km del viaje.'} Ingresa lo que cobraste; la central lo revisa.</span>
        </p>
      )}

      {cobro.lineas.length > 0 && !cobro.al_terminar && (
        <dl className="cobro-lineas">
          {cobro.lineas.map((linea, i) => (
            <div key={i}>
              <dt>{linea.concepto}</dt>
              <dd>{pesos(linea.monto)}</dd>
            </div>
          ))}
        </dl>
      )}

      {cobro.recargos_conductor.length > 0 && (
        <fieldset className="cobro-extras">
          <legend>Recargos que agregas</legend>
          {/* Pulido de Tarifas: los de monto definido son botones («+ Mascota $2.000»); tócalo otra vez para quitarlo. */}
          <div className="cobro-recargos-botones">
            {cobro.recargos_conductor
              .filter((recargo) => !conCantidad(recargo) && !conMonto(recargo))
              .map((recargo) => {
                const puesto = extras.some((e) => e.recargo === recargo.id);
                const valor = recargo.tipo === 'FIJO' ? pesos(recargo.valor) : `${recargo.valor} %`;
                return (
                  <button
                    key={recargo.id}
                    type="button"
                    className="cobro-recargo"
                    aria-pressed={puesto}
                    onClick={() => cambiarExtra(recargo.id, puesto ? null : {})}
                  >
                    {puesto ? '✓' : '+'} {recargo.nombre} {valor}
                  </button>
                );
              })}
          </div>
          {cobro.recargos_conductor.map((recargo) => {
            const actual = extras.find((e) => e.recargo === recargo.id);
            if (conCantidad(recargo) || conMonto(recargo)) {
              const valor = conMonto(recargo) ? actual?.monto : actual?.cantidad;
              return (
                <div key={recargo.id} className="login-campo">
                  <label htmlFor={`recargo-${recargo.id}`}>
                    {recargo.nombre}
                    {conCantidad(recargo) ? ` (${pesos(recargo.valor)} c/u)` : ' (monto)'}
                  </label>
                  <div className="campo-entrada">
                    <input
                      id={`recargo-${recargo.id}`}
                      inputMode="numeric"
                      value={valor ?? ''}
                      placeholder="0"
                      onChange={(e) => {
                        const n = entero(e.target.value);
                        cambiarExtra(recargo.id, n > 0 ? (conMonto(recargo) ? { monto: n } : { cantidad: n }) : null);
                      }}
                    />
                  </div>
                </div>
              );
            }
            return null;
          })}
        </fieldset>
      )}

      {cobro.peajes?.modo === 'COSTO_REAL' && (
        <fieldset className="cobro-extras">
          <legend>Peajes pagados</legend>
          <div className="login-campo">
            <label htmlFor="peajes-reales">Monto de los peajes</label>
            <div className="campo-entrada">
              <span className="campo-prefijo" aria-hidden="true">
                $
              </span>
              <input id="peajes-reales" inputMode="numeric" placeholder="0" value={peajes} onChange={(e) => setPeajes(e.target.value)} />
            </div>
          </div>
          <div className="login-campo">
            <label htmlFor="foto-comprobante">Foto del comprobante{cobro.peajes.requiere_comprobante ? '' : ' (opcional)'}</label>
            {/* DC-100: el selector de archivos del WebView ofrece la cámara; sin plugin nuevo. */}
            <input id="foto-comprobante" type="file" accept="image/*" capture="environment" disabled={subiendo || !servicio} onChange={(e) => void subir(e.target.files?.[0])} />
            {subiendo && <p className="secundario">Subiendo la foto…</p>}
            {comprobante && (
              <p className="ok alerta-bloque alerta-compacta">
                <Icono nombre="check" tamano={16} />
                <span>Comprobante guardado.</span>
              </p>
            )}
          </div>
          {cobro.peajes.paga === 'EMPRESA' && <p className="secundario">Los paga la empresa: no se suman al cobro y se te devuelven en la caja.</p>}
        </fieldset>
      )}

      {distinto && cobro.ajuste_conductor === 'CON_MOTIVO' && (
        <div className="login-campo">
          <label htmlFor="motivo-ajuste">Motivo del cambio de monto</label>
          <select id="motivo-ajuste" className="campo-select" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="">Elige…</option>
            {cobro.motivos_ajuste.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <p className="secundario">
            {estado.aprobacion
              ? `Supera el tope de ${pesos(cobro.tope_ajuste)}: la central debe aprobarlo antes de finalizar.`
              : `Hasta ${pesos(cobro.tope_ajuste)} de diferencia sin aprobación.`}
          </p>
        </div>
      )}

      {pendiente?.estado === 'PENDIENTE_APROBACION' && (
        <p className="aviso alerta-bloque" role="status">
          <Icono nombre="reloj" tamano={18} />
          <span>
            Tu ajuste de {pesos(pendiente.monto)} espera la aprobación de la central. Si no responde, desde el {fechaYHora(pendiente.espera_hasta)} puedes
            finalizar igual y queda pendiente para la caja.
          </span>
        </p>
      )}
      {pendiente?.estado === 'RECHAZADO' && (
        <p className="error alerta-bloque" role="alert">
          <Icono nombre="alerta" tamano={18} />
          <span>
            La central rechazó el ajuste{pendiente.motivo_resolucion ? `: ${pendiente.motivo_resolucion}` : ''}. Cobra {pesos(cobro.cobro_esperado)}.
          </span>
        </p>
      )}
      {falla && (
        <p className="error alerta-bloque alerta-compacta" role="alert">
          <Icono nombre="alerta" tamano={16} />
          <span>{falla}</span>
        </p>
      )}
    </section>
  );
}
