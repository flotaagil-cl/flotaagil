import { useEffect, useState } from 'react';
import { Icono } from '../componentes/Icono';
import { segundosRestantes, type Asignacion } from '../conductor/canal';
import { vibrar } from '../haptica';

interface Props {
  asignacion: Asignacion;
  /** Envía la respuesta; resuelve con el mensaje de error, o null si se registró. */
  responder: (aceptar: boolean) => Promise<string | null>;
  ocultar: () => void;
}

/**
 * Botones Rechazar (izquierda) y Aceptar viaje (derecha) del viaje asignado (HU-15, maqueta 06).
 * Al terminar los 60 s (RN-04) ofrece volver al inicio.
 */
export function Responder({ asignacion, responder, ocultar }: Props) {
  const [enviando, setEnviando] = useState<'aceptar' | 'rechazar' | null>(null);
  const [falla, setFalla] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now()), 500);
    return () => clearInterval(reloj);
  }, []);
  const vencida = segundosRestantes(asignacion.vence_en, ahora) === 0;

  async function enviar(aceptar: boolean) {
    vibrar(aceptar ? 20 : 12);
    setEnviando(aceptar ? 'aceptar' : 'rechazar');
    setFalla(null);
    const error = await responder(aceptar);
    if (error) setFalla(error);
    setEnviando(null);
  }

  return (
    <>
      {falla && (
        <p className="error alerta-bloque asignado-alerta" role="alert">
          <Icono nombre="alerta" tamano={18} />
          <span>{falla}</span>
        </p>
      )}
      {vencida ? (
        <div className="asignado-vencida">
          <button
            className="principal"
            type="button"
            onClick={() => {
              vibrar(12);
              ocultar();
            }}
          >
            Volver al inicio
          </button>
        </div>
      ) : (
        <div className="responder">
          <button className="principal asignado-rechazar" type="button" disabled={enviando !== null} onClick={() => void enviar(false)}>
            {enviando === 'rechazar' ? 'Rechazando…' : 'Rechazar'}
          </button>
          <button className="principal asignado-aceptar" type="button" disabled={enviando !== null} onClick={() => void enviar(true)}>
            <Icono nombre="check" tamano={19} />
            <span>{enviando === 'aceptar' ? 'Aceptando…' : 'Aceptar viaje'}</span>
          </button>
        </div>
      )}
    </>
  );
}
