import { useEffect, useState, type ReactNode } from 'react';
import { Icono } from '../componentes/Icono';
import { segundosRestantes, type Asignacion } from '../conductor/canal';
import { fechaYHora, pesos } from '../hora';
import { VueloDelViaje } from './VueloDelViaje';
import { ORIGENES, type Cobro } from '../conductor/cobro';

const RADIO = 46;
const PERIMETRO = 2 * Math.PI * RADIO;
const PLAZO_S = 60;

/**
 * Pantalla prioritaria de viaje asignado (HU-14, maquetas 06 y 11): ocupa toda la pantalla con fondo degradado,
 * anillo de cuenta regresiva de 60 s, ficha blanca centrada y botones Rechazar / Aceptar en la zona inferior.
 */
function textoDelPrecio(cobro: Cobro): string {
  if (cobro.estado === 'POR_CALCULAR') return 'Por calcular';
  if (cobro.al_terminar) return cobro.tarifa ? `Según los km: ${cobro.tarifa}` : 'Según los km recorridos';
  const origen = cobro.origen ? ORIGENES[cobro.origen] : null;
  return `${pesos(cobro.cobro_esperado)}${origen ? ` · ${origen}` : ''}`;
}

export function ViajeAsignado({ asignacion, acciones }: { asignacion: Asignacion; acciones?: ReactNode }) {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now()), 500);
    return () => clearInterval(reloj);
  }, []);
  const quedan = segundosRestantes(asignacion.vence_en, ahora);
  const progreso = Math.max(0, Math.min(1, quedan / PLAZO_S));

  if (quedan === 0) {
    return (
      <section className="asignado-pantalla asignado-pantalla-vencida" aria-labelledby="titulo-asignado">
        <div className="asignado-vencida-contenido">
          <span className="consentimiento-icono" aria-hidden="true">
            <Icono nombre="reloj" tamano={32} />
          </span>
          <h2 id="titulo-asignado">Se acabó el tiempo para responder</h2>
          <p className="secundario">El viaje volvió a la central para reasignarlo. Sigues en turno para recibir el próximo.</p>
        </div>
        <footer className="asignado-pie-vencida">{acciones}</footer>
      </section>
    );
  }

  return (
    <section className="asignado-pantalla" aria-labelledby="titulo-asignado" aria-describedby="datos-asignado">
      <span className="login-circulo-grande" aria-hidden="true" />
      <span className="login-circulo-chico" aria-hidden="true" />

      <div className="asignado-superior">
        <h2 id="titulo-asignado" className="asignado-titulo">
          Nuevo viaje asignado
        </h2>

        <div className="asignado-anillo" aria-hidden="true">
          <svg viewBox="0 0 112 112">
            <circle className="asignado-anillo-base" cx="56" cy="56" r={RADIO} />
            <circle
              className="asignado-anillo-progreso"
              cx="56"
              cy="56"
              r={RADIO}
              strokeDasharray={PERIMETRO}
              strokeDashoffset={PERIMETRO * (1 - progreso)}
            />
          </svg>
          <div className="asignado-anillo-centro">
            <span className="asignado-segundos">{quedan}</span>
            <span className="asignado-segundos-etiqueta">segundos</span>
          </div>
        </div>
        <p className="solo-lector" aria-live="assertive">
          {`Responde en ${quedan} segundos`}
        </p>
      </div>

      <div className="asignado-centro">
        <div className="asignado-datos-caja">
          <div className="asignado-datos-cabecera">
            <strong>Recogida {fechaYHora(asignacion.recogida_en)}</strong>
          </div>
          <dl id="datos-asignado" className="lista-datos">
            <VueloDelViaje vuelo={asignacion.vuelo} enAeropuerto={asignacion.en_aeropuerto_a_las} />
            <dt>Origen</dt>
            <dd>{asignacion.origen.direccion}</dd>
            <dt>Destino</dt>
            <dd>{asignacion.destino.direccion}</dd>
            <dt>Pasajero</dt>
            <dd>{asignacion.pasajero}</dd>
            {asignacion.cobro ? (
              <>
                {/* CC-28 (HU-86): el precio lo calcula la tarifa de la empresa. */}
                <dt>Precio</dt>
                <dd className="precio-asignado">{textoDelPrecio(asignacion.cobro)}</dd>
              </>
            ) : (
              <>
                <dt>Tarifa</dt>
                <dd>{asignacion.tarifa === null ? 'Por definir' : pesos(asignacion.tarifa)}</dd>
              </>
            )}
          </dl>
        </div>
      </div>

      <footer className="asignado-pie">{acciones}</footer>
    </section>
  );
}
