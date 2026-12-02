import { useState, type FormEvent } from 'react';
import { Icono } from '../componentes/Icono';
import { leerMonto, metodosDePago, pasoSiguiente, type Accion, type MetodoPago } from '../conductor/ejecucion';
import { vibrar } from '../haptica';
import { pesos } from '../hora';
import type { Cobro, Extra } from '../conductor/cobro';
import type { ViajeActivo } from '../navegacion';
import { evaluarCobro, type DatosCobro, type ServicioCobro } from '../conductor/cobro';
import { CobroDelViaje } from './CobroDelViaje';

export interface Pago extends DatosCobro {
  metodo: MetodoPago;
  monto: number;
}

interface Props {
  viaje: ViajeActivo;
  /** Registra el paso; resuelve con el mensaje de error, o null si quedó registrado. */
  avanzar: (accion: Accion | 'finalizar', pago?: Pago) => Promise<string | null>;
  /** CC-28 (HU-86): precio final con el GPS y foto del comprobante. */
  servicioCobro?: ServicioCobro;
}

/** Monto inicial: lo que corresponde según la tarifa; sin tarifa, la tarifa informada (si la hay). */
function montoInicial(viaje: ViajeActivo, cobro: Cobro | null | undefined): string {
  if (cobro && cobro.estado !== 'POR_CALCULAR' && !cobro.al_terminar) return String(cobro.cobro_esperado);
  if (cobro) return '';
  return viaje.tarifa === null ? '' : String(viaje.tarifa);
}

/** Botón del paso siguiente y, con el pasajero a bordo, el pago obligatorio para finalizar (HU-16, RN-10). */
export function AvanceViaje({ viaje, avanzar, servicioCobro }: Props) {
  const metodos = metodosDePago(viaje.convenio);
  const [metodo, setMetodo] = useState<MetodoPago>(metodos[0].valor);
  // CC-28: el cobro llega con el viaje (y se actualiza con él: un ajuste aprobado o rechazado); al calcular el
  // precio final con el GPS se usa el calculado hasta que el viaje traiga uno fijo.
  const [calculado, setCalculado] = useState<Cobro | null>(null);
  const cobro = viaje.cobro && (viaje.cobro.estado === 'FIJA' || !calculado) ? viaje.cobro : (calculado ?? viaje.cobro ?? null);
  const [monto, setMonto] = useState(montoInicial(viaje, viaje.cobro));
  const [motivo, setMotivo] = useState('');
  const [extras, setExtras] = useState<Extra[]>([]);
  const [peajes, setPeajes] = useState('');
  const [comprobante, setComprobante] = useState<string | null>(null);
  const [errorMonto, setErrorMonto] = useState<string | null>(null);
  const [falla, setFalla] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const paso = pasoSiguiente(viaje.estado);

  async function enviar(accion: Accion | 'finalizar', pago?: Pago) {
    vibrar(accion === 'finalizar' ? 22 : 16);
    setEnviando(true);
    setFalla(null);
    const error = await avanzar(accion, pago);
    if (error) setFalla(error);
    setEnviando(false);
  }

  const leidoAhora = leerMonto(monto);
  // Pulido de Tarifas: con un precio ya calculado, «con motivo» muestra el total fijo y «Cobré otro monto»;
  // «no puede cambiar» no deja editarlo; «libre» (o sin precio) lo deja escribir como antes.
  const [otroMonto, setOtroMonto] = useState(false);
  const conPrecio = Boolean(cobro && cobro.estado !== 'POR_CALCULAR' && !cobro.al_terminar);
  const montoFijo = conPrecio && cobro!.ajuste_conductor !== 'LIBRE' && !otroMonto;
  const actual = cobro ? evaluarCobro(cobro, leidoAhora.monto ?? null, motivo, extras, peajes, comprobante) : null;

  function finalizar(evento: FormEvent) {
    evento.preventDefault();
    if (cobro?.al_terminar) {
      setFalla('Calcula el precio final antes de cobrar.');
      return;
    }
    const leido = leerMonto(monto);
    setErrorMonto(leido.error ?? null);
    if (leido.monto === undefined) return;
    if (cobro) {
      const estado = evaluarCobro(cobro, leido.monto, motivo, extras, peajes, comprobante);
      if (estado.error) {
        setFalla(estado.error);
        return;
      }
      void enviar('finalizar', { metodo, monto: leido.monto, ...estado.datos });
      return;
    }
    void enviar('finalizar', { metodo, monto: leido.monto });
  }

  const aviso = falla && (
    <p className="error alerta-bloque" role="alert">
      <Icono nombre="alerta" tamano={18} />
      <span>{falla}</span>
    </p>
  );

  if (paso) {
    return (
      <div className="avance">
        {viaje.estado === 'EN_CAMINO' && (
          <p className="secundario">La llegada se marca sola a 150 m del punto de recogida.</p>
        )}
        {viaje.estado === 'EN_ZONA' && (
          <p className="aviso alerta-bloque alerta-compacta">
            <Icono nombre="ubicacion" tamano={18} />
            <span>Llegaste al punto de recogida.</span>
          </p>
        )}
        {aviso}
        <button className="principal" type="button" disabled={enviando} onClick={() => void enviar(paso.accion)}>
          {enviando ? paso.enviando : paso.texto}
        </button>
      </div>
    );
  }

  return (
    <form className="avance" onSubmit={finalizar} noValidate>
      {cobro && (
        <CobroDelViaje
          cobro={cobro}
          monto={leidoAhora.monto ?? null}
          motivo={motivo}
          setMotivo={setMotivo}
          extras={extras}
          setExtras={(nuevos) => {
            setExtras(nuevos);
            // Si el monto era el que correspondía, sigue al total con los recargos nuevos.
            if (actual && leidoAhora.monto === actual.debe) {
              setMonto(String(evaluarCobro(cobro, null, motivo, nuevos, peajes, comprobante).debe));
            }
          }}
          peajes={peajes}
          setPeajes={(texto) => {
            setPeajes(texto);
            if (actual && leidoAhora.monto === actual.debe) {
              setMonto(String(evaluarCobro(cobro, null, motivo, extras, texto, comprobante).debe));
            }
          }}
          comprobante={comprobante}
          setComprobante={setComprobante}
          servicio={servicioCobro}
          alCambiarCobro={setCalculado}
          usarMonto={(valor) => setMonto(String(valor))}
        />
      )}
      {!cobro && viaje.tarifa !== null && (
        <div className="finalizar-referencia">
          <span className="secundario">Tarifa informada</span>
          <strong>{pesos(viaje.tarifa)}</strong>
        </div>
      )}

      <div className="login-campo">
        <span id="metodo-pago-titulo" className="etiqueta-campo">
          Método de pago
        </span>
        <div className="metodos-pago" role="radiogroup" aria-labelledby="metodo-pago-titulo">
          {metodos.map((opcion) => (
            <button
              key={opcion.valor}
              type="button"
              role="radio"
              aria-checked={metodo === opcion.valor}
              className={metodo === opcion.valor ? 'metodo-opcion activo' : 'metodo-opcion'}
              onClick={() => setMetodo(opcion.valor)}
            >
              {opcion.texto}
            </button>
          ))}
        </div>
      </div>

      {montoFijo && cobro!.ajuste_conductor === 'CON_MOTIVO' && (
        <button
          className="principal secundaria cobro-otro-monto"
          type="button"
          onClick={() => {
            setOtroMonto(true);
            setTimeout(() => document.getElementById('monto')?.focus(), 0);
          }}
        >
          Cobré otro monto
        </button>
      )}
      {otroMonto && (
        <button
          className="boton-secundario-ancho"
          type="button"
          onClick={() => {
            setOtroMonto(false);
            if (actual) setMonto(String(actual.debe));
            setMotivo('');
          }}
        >
          Volver al monto calculado
        </button>
      )}

      <div className="login-campo" hidden={montoFijo}>
        <label htmlFor="monto">Monto cobrado (CLP)</label>
        <div className={errorMonto ? 'campo-entrada campo-entrada-error' : 'campo-entrada'}>
          <span className="campo-prefijo" aria-hidden="true">
            $
          </span>
          <input
            id="monto"
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            value={monto}
            readOnly={cobro?.ajuste_conductor === 'NINGUNO' && cobro.estado !== 'POR_CALCULAR' && !cobro.al_terminar}
            aria-invalid={errorMonto !== null}
            aria-describedby={errorMonto ? 'monto-error' : undefined}
            onChange={(e) => {
              setMonto(e.target.value);
              setErrorMonto(null);
            }}
          />
        </div>
        {errorMonto && (
          <p className="error alerta-bloque alerta-compacta" id="monto-error" role="alert">
            <Icono nombre="alerta" tamano={16} />
            <span>{errorMonto}</span>
          </p>
        )}
      </div>

      {aviso}
      <button className="principal" type="submit" disabled={enviando}>
        <Icono nombre="check" tamano={18} />
        <span>{enviando ? 'Finalizando…' : 'Finalizar viaje'}</span>
      </button>
    </form>
  );
}
