import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { components } from '../api/esquema';
import { Icono } from '../diseno/Icono';
import { useEntorno } from '../entornoContexto';
import type { CrearSocket } from '../mapa/conexion';
import { ESTADOS } from '../reservas/etiquetas';
import { tieneModulo } from '../rutas/tabla';
import { useSesion } from '../sesion/SesionProvider';
import { ConexionIndicadores, TEXTO_FASE, type FaseIndicadores } from './conexionIndicadores';
import estilos from './Inicio.module.css';
import { CLAVE_INDICADORES, useIndicadores } from './useIndicadores';

type EstadoViaje = components['schemas']['EstadoViajeEnum'];
type TonoKpi = 'ok' | 'aviso' | 'neutro' | 'esmeralda';

const TONO_ESTADO: Record<EstadoViaje, 'aviso' | 'esmeralda' | 'ok' | 'peligro'> = {
  PENDIENTE_CONFIRMACION: 'aviso',
  SOLICITADO: 'aviso',
  ASIGNADO: 'esmeralda',
  ACEPTADO: 'esmeralda',
  EN_CAMINO: 'esmeralda',
  EN_ZONA: 'esmeralda',
  PASAJERO_A_BORDO: 'esmeralda',
  FINALIZADO: 'ok',
  CANCELADO: 'peligro',
};

interface Props {
  crearSocket?: CrearSocket;
  alCambiarFase?: (fase: FaseIndicadores) => void;
}

function TarjetaKpi({
  titulo,
  valor,
  detalle,
  tono,
  destino,
  alertaDetalle = false,
}: {
  titulo: string;
  valor: number;
  detalle: string;
  tono: TonoKpi;
  destino: string | null;
  alertaDetalle?: boolean;
}) {
  const contenido = (
    <>
      <span className={estilos.kpiEtiqueta}>{titulo}</span>
      <strong className={estilos.kpiValor}>{valor}</strong>
      <span className={estilos.kpiDetalle} data-alerta={alertaDetalle || undefined}>
        {detalle}
      </span>
      {destino && <Icono nombre="flechaDerecha" tamano={16} className={estilos.kpiFlecha} />}
    </>
  );

  if (destino) {
    return (
      <Link to={destino} className={`${estilos.kpi} ${estilos.kpiEnlace}`} data-tono={tono}>
        {contenido}
      </Link>
    );
  }

  return (
    <div className={estilos.kpi} data-tono={tono}>
      {contenido}
    </div>
  );
}

/** HU-01: indicadores operativos (flota, vuelos del día y reservas por estado), sin recargar. `crearSocket` se reemplaza en las pruebas. */
export function Indicadores({ crearSocket, alCambiarFase }: Props) {
  const entorno = useEntorno();
  const { sesion, estado: estadoSesion } = useSesion();
  const autenticado = estadoSesion.fase === 'autenticada';
  const esAdmin = autenticado && estadoSesion.usuario.rol === 'ADMINISTRADOR';
  const modulos = autenticado ? estadoSesion.usuario.modulos : undefined;
  // HU-75 (DC-79): sin el módulo correspondiente, las cifras se ven pero no enlazan a la pantalla apagada.
  const conReservas = autenticado && (esAdmin || tieneModulo(modulos, 'RESERVAS'));
  const conMapa = autenticado && (esAdmin || tieneModulo(modulos, 'MAPA'));
  const conConductores = autenticado && (esAdmin || tieneModulo(modulos, 'CONDUCTORES'));
  const conVuelos = autenticado && (esAdmin || tieneModulo(modulos, 'VUELOS'));

  const cliente = useQueryClient();
  const [fase, setFase] = useState<FaseIndicadores>('conectando');
  const consulta = useIndicadores();
  const conexion = useMemo(
    () =>
      new ConexionIndicadores(
        `${entorno.origen.replace(/^http/, 'ws')}/ws/indicadores/`,
        sesion,
        () => void cliente.invalidateQueries({ queryKey: CLAVE_INDICADORES }),
        (nueva) => {
          setFase(nueva);
          alCambiarFase?.(nueva);
        },
        crearSocket,
      ),
    [entorno, sesion, cliente, crearSocket, alCambiarFase],
  );

  useEffect(() => {
    conexion.iniciar();
    return () => conexion.detener();
  }, [conexion]);

  const vuelos = consulta.data?.vuelos ?? { total: 0, con_alerta: 0 };
  const detalleVuelos =
    vuelos.con_alerta > 0
      ? vuelos.con_alerta === 1
        ? '1 con demora o alerta'
        : `${vuelos.con_alerta} con demora o alerta`
      : vuelos.total === 0
        ? 'Sin vuelos programados hoy'
        : 'Sin demoras ni alertas';

  const destinoEnLinea = conMapa ? '/mapa' : conConductores ? '/conductores' : null;
  const destinoFueraLinea = conConductores ? '/conductores' : conMapa ? '/mapa' : null;

  return (
    <section className={estilos.indicadores} aria-labelledby="titulo-indicadores">
      {!alCambiarFase && (
        <div className={estilos.tituloIndicadores}>
          <span aria-live="polite">{TEXTO_FASE[fase]}</span>
        </div>
      )}
      {consulta.isPending ? (
        <p className={estilos.estadoCarga}>Cargando indicadores…</p>
      ) : consulta.isError ? (
        <div className={estilos.alertaError} role="alert">
          <p>No se pudieron cargar los indicadores.</p>
          <button type="button" className={estilos.botonReintentar} onClick={() => void consulta.refetch()}>
            Reintentar
          </button>
        </div>
      ) : (
        <>
          {consulta.data.sin_confirmar > 0 && (
            <p className={estilos.alertaSinConfirmar} role="alert">
              <Icono nombre="alerta" tamano={18} className={estilos.iconoAlerta} />
              <span>
                {conReservas ? (
                  <Link to="/reservas?sin_confirmar=true&desde=">
                    {consulta.data.sin_confirmar === 1 ? '1 reserva sin confirmar' : `${consulta.data.sin_confirmar} reservas sin confirmar`}
                  </Link>
                ) : consulta.data.sin_confirmar === 1 ? (
                  '1 reserva sin confirmar'
                ) : (
                  `${consulta.data.sin_confirmar} reservas sin confirmar`
                )}
                : venció su plazo. Confírmalas por teléfono o cancélalas.
              </span>
            </p>
          )}

          {/* Bloque 1: KPIs principales */}
          <ul className={estilos.cifras} aria-label="Indicadores operativos">
            <li>
              <TarjetaKpi
                titulo="En línea con señal"
                valor={consulta.data.vehiculos.en_linea_con_senal}
                detalle={conMapa ? 'Ver en mapa en vivo' : 'En turno con GPS activo'}
                tono="ok"
                destino={destinoEnLinea}
              />
            </li>
            <li>
              <TarjetaKpi
                titulo="En línea sin señal"
                valor={consulta.data.vehiculos.en_linea_sin_senal}
                detalle={conMapa ? 'Revisar señal en mapa' : 'Sin posición reciente'}
                tono="aviso"
                destino={destinoEnLinea}
              />
            </li>
            <li>
              <TarjetaKpi
                titulo="Vehículos fuera de línea"
                valor={consulta.data.vehiculos.fuera_de_linea}
                detalle={conConductores ? 'Ver estado de conductores' : 'Fuera de turno'}
                tono="neutro"
                destino={destinoFueraLinea}
              />
            </li>
            <li>
              <TarjetaKpi
                titulo="Vuelos de hoy"
                valor={vuelos.total}
                detalle={detalleVuelos}
                tono="esmeralda"
                destino={conVuelos ? '/vuelos-de-hoy' : null}
                alertaDetalle={vuelos.con_alerta > 0}
              />
            </li>
          </ul>

          {/* Bloque 2: Flujo de reservas del día */}
          <div className={estilos.flujoTarjeta}>
            <div className={estilos.flujoCabecera}>
              <h2 id="titulo-indicadores">Flujo de reservas hoy</h2>
              <span className={estilos.flujoResumen}>
                {consulta.data.reservas.total === 1 ? '1 reserva en total' : `${consulta.data.reservas.total} reservas en total`}
              </span>
            </div>
            <ul className={estilos.porEstado} aria-label="Reservas del día por estado">
              {consulta.data.reservas.por_estado.map(({ estado, cantidad }) => (
                <li key={estado}>
                  {conReservas ? (
                    <Link
                      to={`/reservas?fecha=${consulta.data.fecha}&estado=${estado}`}
                      className={estilos.chipEstado}
                      data-activo={cantidad > 0}
                      data-tono={cantidad > 0 ? TONO_ESTADO[estado] : 'cero'}
                    >
                      <span className={estilos.nombreEstado}>{ESTADOS[estado]}</span>
                      <strong className={estilos.contadorEstado}>{cantidad}</strong>
                    </Link>
                  ) : (
                    <span className={estilos.chipEstado} data-activo={cantidad > 0} data-tono={cantidad > 0 ? TONO_ESTADO[estado] : 'cero'}>
                      <span className={estilos.nombreEstado}>{ESTADOS[estado]}</span>
                      <strong className={estilos.contadorEstado}>{cantidad}</strong>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
