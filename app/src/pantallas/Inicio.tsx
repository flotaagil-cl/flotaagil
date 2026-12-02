import { useState, type ReactNode } from 'react';
import type { MensajeChat } from '../chat/canal';
import { DeslizarParaActualizar } from '../componentes/DeslizarParaActualizar';
import { Icono } from '../componentes/Icono';
import { Marca } from '../componentes/Marca';
import type { Asignacion } from '../conductor/canal';
import type { Accion } from '../conductor/ejecucion';
import type { EstadoEnvio } from '../gps/envio';
import type { EstadoRastreo } from '../gps/turno';
import { vibrar } from '../haptica';
import { horaDeChile } from '../hora';
import type { ViajeActivo } from '../navegacion';
import { vehiculoParaTurno, type Perfil } from '../perfil';
import type { Usuario } from '../sesion/sesion';
import { AvanceViaje, type Pago } from './AvanceViaje';
import { Responder } from './Responder';
import { ViajeAsignado } from './ViajeAsignado';
import { ViajeEnCurso } from './ViajeEnCurso';
import type { ServicioCobro } from '../conductor/cobro';

const ESTADOS = { DISPONIBLE: 'Disponible', NO_DISPONIBLE: 'No disponible', EN_VIAJE: 'En viaje' } as const;
/** CC-27: cada estado se distingue por ícono y texto, no solo por el color. */
const ICONO_ESTADO = { DISPONIBLE: 'check', NO_DISPONIBLE: 'reloj', EN_VIAJE: 'auto' } as const;

interface Props {
  usuario: Usuario;
  perfil: Perfil;
  viaje: ViajeActivo | null;
  avanzar: (accion: Accion | 'finalizar', pago?: Pago) => Promise<string | null>;
  /** CC-28 (HU-86): precio final con el GPS y foto del comprobante. */
  servicioCobro?: ServicioCobro;
  asignacion: Asignacion | null;
  responder: (id: number, aceptar: boolean) => Promise<string | null>;
  ocultarAsignacion: (id: number) => void;
  envio: EstadoEnvio;
  rastreo: EstadoRastreo;
  /** Cambia el turno; resuelve con el mensaje de error del backend, o null si se cambió. */
  cambiarTurno: (estado: 'DISPONIBLE' | 'NO_DISPONIBLE', vehiculo?: number) => Promise<string | null>;
  actualizar: () => Promise<unknown>;
  verChat: () => void;
  verBateria: () => void;
  avisoChat?: MensajeChat | null;
  abrirAjustes: () => void;
  barraInferior: ReactNode;
}

/** Inicio del conductor: viaje asignado a pantalla completa (HU-14/15), viaje en curso (HU-16/17), turno (HU-13) y GPS. */
export function Inicio({
  usuario,
  perfil,
  viaje,
  avanzar,
  servicioCobro,
  asignacion,
  responder,
  ocultarAsignacion,
  envio,
  rastreo,
  cambiarTurno,
  actualizar,
  verChat,
  verBateria,
  avisoChat,
  abrirAjustes,
  barraInferior,
}: Props) {
  const enTurno = perfil.estado !== 'NO_DISPONIBLE';
  const [elegido, setElegido] = useState<number | null>(null);
  const [falla, setFalla] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState(false);
  const turno = vehiculoParaTurno(perfil, elegido);
  const marcaEmpresa = usuario.empresa.apariencia?.nombre_marca || usuario.empresa.razon_social;
  const subtituloBarra = perfil.vehiculo_activo ? `${marcaEmpresa} · ${perfil.vehiculo_activo.patente}` : marcaEmpresa;

  async function cambiar(estado: 'DISPONIBLE' | 'NO_DISPONIBLE') {
    vibrar(18);
    setCambiando(true);
    setFalla(null);
    setFalla(await cambiarTurno(estado, estado === 'DISPONIBLE' ? turno.vehiculo : undefined));
    setCambiando(false);
  }

  if (asignacion) {
    return (
      <main className="app-pantalla">
        <ViajeAsignado
          asignacion={asignacion}
          acciones={
            <Responder
              asignacion={asignacion}
              responder={(aceptar) => responder(asignacion.asignacion, aceptar)}
              ocultar={() => ocultarAsignacion(asignacion.asignacion)}
            />
          }
        />
      </main>
    );
  }

  return (
    <DeslizarParaActualizar alActualizar={actualizar}>
      <main className="app-pantalla">
        <header className="app-barra">
          <div className="barra-marca">
            <Marca clase="barra-logo" tamano={20} />
            <div className="barra-titulos">
              <h1>Hola, {usuario.nombre}</h1>
              <p className="barra-subtitulo">{subtituloBarra}</p>
            </div>
          </div>
          <span className="barra-estado" data-estado={perfil.estado}>
            <Icono nombre={ICONO_ESTADO[perfil.estado]} tamano={14} />
            {ESTADOS[perfil.estado]}
          </span>
        </header>

        <div className="app-cuerpo app-cuerpo-con-barra">
          {viaje && (
            <ViajeEnCurso viaje={viaje}>
              <AvanceViaje key={`${viaje.id}-${viaje.estado}`} viaje={viaje} avanzar={avanzar} servicioCobro={servicioCobro} />
            </ViajeEnCurso>
          )}

          {avisoChat && (
            <div className="aviso alerta-bloque" role="status">
              <Icono nombre="mensaje" tamano={18} />
              <div className="alerta-cuerpo">
                <p className="alerta-texto">{`Nuevo mensaje de ${avisoChat.autor}: ${avisoChat.texto}`}</p>
                <button type="button" className="alerta-accion" onClick={verChat}>
                  Abrir chat
                </button>
              </div>
            </div>
          )}

          {perfil.fila && (
            <div className="tarjeta tarjeta-destacada tarjeta-fila-hero" role="status">
              <div className="tarjeta-cabecera">
                <span className="tarjeta-icono">
                  <Icono nombre="ubicacion" tamano={18} />
                </span>
                <h2>Fila del aeropuerto</h2>
              </div>
              <p className="fila-numero">
                <strong>{`${perfil.fila.posicion}°`}</strong>
                <span>en la fila</span>
              </p>
              <p className="tarjeta-dato-principal">
                {perfil.fila.posicion === 1 ? 'Eres el primero' : `Vas en el lugar ${perfil.fila.posicion}`} de {perfil.fila.total} · {perfil.fila.zona}
              </p>
              <p className="secundario">Sales de la fila si dejas la zona, terminas el turno o te asignan un viaje.</p>
            </div>
          )}

          {viaje ? (
            <div className="resumen-compacto">
              <div className="tarjeta compacta">
                <div className="fila-compacta">
                  <h2>Turno</h2>
                  <span>
                    {ESTADOS[perfil.estado]} · {perfil.vehiculo_activo?.patente ?? 'Sin declarar'}
                  </span>
                </div>
                {falla && (
                  <div className="error alerta-bloque alerta-compacta" role="alert">
                    <Icono nombre="alerta" tamano={18} />
                    <span>{falla}</span>
                  </div>
                )}
              </div>

              <div className="tarjeta compacta" aria-live="polite">
                <div className="fila-compacta">
                  <h2>Ubicación</h2>
                  {!enTurno ? (
                    <span className="secundario">No disponible</span>
                  ) : rastreo.error === 'permiso' ? (
                    <span className="campo-error">Sin permiso</span>
                  ) : rastreo.error ? (
                    <span className="campo-error">Error GPS</span>
                  ) : rastreo.activo ? (
                    <span className="ok etiqueta-compacta">
                      <Icono nombre="check" tamano={14} />{' '}
                      GPS activo ({perfil.estado === 'EN_VIAJE' ? '10 s' : '30 s'})
                      {envio.ultimoEnvio ? ` · ${horaDeChile(envio.ultimoEnvio)}` : ''}
                    </span>
                  ) : (
                    <span className="secundario">Iniciando GPS…</span>
                  )}
                </div>
                {enTurno && rastreo.error === 'permiso' && (
                  <div className="error alerta-bloque alerta-compacta" role="alert">
                    <Icono nombre="alerta" tamano={18} />
                    <div className="alerta-cuerpo">
                      <p className="alerta-texto">Falta el permiso de ubicación.</p>
                      <button type="button" className="alerta-accion" onClick={abrirAjustes}>
                        <Icono nombre="configuracion" tamano={16} />
                        <span>Abrir ajustes</span>
                      </button>
                    </div>
                  </div>
                )}
                {enTurno && rastreo.activo && envio.error === 'sin_conexion' && (
                  <div className="aviso alerta-bloque alerta-compacta">
                    <Icono nombre="alerta" tamano={18} />
                    <span>Sin conexión: {envio.pendientes} posiciones esperan para enviarse.</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="tarjeta">
                <div className="tarjeta-cabecera">
                  <span className="tarjeta-icono">
                    <Icono nombre="reloj" tamano={18} />
                  </span>
                  <h2>Turno</h2>
                </div>
                <dl className="lista-datos">
                  <dt>Estado</dt>
                  <dd>{ESTADOS[perfil.estado]}</dd>
                  <dt>Vehículo</dt>
                  <dd>{perfil.vehiculo_activo?.patente ?? 'Sin declarar'}</dd>
                </dl>
                {falla && (
                  <div className="error alerta-bloque" role="alert">
                    <Icono nombre="alerta" tamano={18} />
                    <span>{falla}</span>
                  </div>
                )}

                {perfil.estado === 'NO_DISPONIBLE' &&
                  (perfil.vehiculos.length === 0 ? (
                    <div className="aviso alerta-bloque">
                      <Icono nombre="alerta" tamano={18} />
                      <span>No tienes vehículos asociados. Habla con el administrador de tu empresa.</span>
                    </div>
                  ) : (
                    <>
                      {perfil.vehiculos.length > 1 && (
                        <fieldset className="vehiculos">
                          <legend>¿Qué vehículo usarás?</legend>
                          {perfil.vehiculos.map((vehiculo) => (
                            <label key={vehiculo.id} className="opcion">
                              <input
                                type="radio"
                                name="vehiculo"
                                checked={elegido === vehiculo.id}
                                onChange={() => setElegido(vehiculo.id)}
                              />
                              {vehiculo.patente} · {vehiculo.marca_modelo}
                            </label>
                          ))}
                        </fieldset>
                      )}
                      <button className="principal" type="button" disabled={!turno.listo || cambiando} onClick={() => void cambiar('DISPONIBLE')}>
                        {cambiando ? 'Empezando…' : 'Empezar turno (Disponible)'}
                      </button>
                    </>
                  ))}
                {perfil.estado === 'DISPONIBLE' && (
                  <button className="principal secundaria" type="button" disabled={cambiando} onClick={() => void cambiar('NO_DISPONIBLE')}>
                    {cambiando ? 'Terminando…' : 'Terminar turno (No disponible)'}
                  </button>
                )}
                {perfil.estado === 'EN_VIAJE' && <p className="secundario nota-turno">Estás en un viaje: el turno sigue hasta terminarlo.</p>}
              </div>

              <div className="tarjeta" aria-live="polite">
                <div className="tarjeta-cabecera">
                  <span className="tarjeta-icono">
                    <Icono nombre="ubicacion" tamano={18} />
                  </span>
                  <h2>Ubicación</h2>
                </div>
                {!enTurno ? (
                  <p className="secundario">No se registra: estás No disponible.</p>
                ) : rastreo.error === 'permiso' ? (
                  <div className="error alerta-bloque" role="alert">
                    <Icono nombre="alerta" tamano={20} />
                    <div className="alerta-cuerpo">
                      <p className="alerta-texto">Falta el permiso de ubicación. Sin él no se puede registrar tu posición en turno.</p>
                      <button type="button" className="alerta-accion" onClick={abrirAjustes}>
                        <Icono nombre="configuracion" tamano={16} />
                        <span>Abrir ajustes</span>
                      </button>
                    </div>
                  </div>
                ) : rastreo.error ? (
                  <div className="error alerta-bloque" role="alert">
                    <Icono nombre="alerta" tamano={20} />
                    <span>No se pudo iniciar el GPS.</span>
                  </div>
                ) : rastreo.activo ? (
                  <>
                    <div className="ok alerta-bloque">
                      <Icono nombre="check" tamano={18} />
                      <span>Registrando tu ubicación ({perfil.estado === 'EN_VIAJE' ? 'cada 10 s' : 'cada 30 s'}).</span>
                    </div>
                    {envio.ultimoEnvio && <p className="secundario dato-gps">Último envío: {horaDeChile(envio.ultimoEnvio)}</p>}
                    {envio.error === 'sin_conexion' && (
                      <div className="aviso alerta-bloque">
                        <Icono nombre="alerta" tamano={18} />
                        <span>Sin conexión: {envio.pendientes} posiciones esperan para enviarse.</span>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="secundario">Iniciando el GPS…</p>
                )}
              </div>

              <div className="aviso alerta-bloque bateria-banner">
                <Icono nombre="bateria" tamano={20} />
                <div className="alerta-cuerpo">
                  <strong>Para que el GPS no se corte</strong>
                  <p className="alerta-texto">Quita el ahorro de batería para esta app y permite su inicio automático.</p>
                  <button type="button" className="alerta-accion" onClick={verBateria}>
                    <span>Ver cómo</span>
                    <Icono nombre="derecha" tamano={16} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {barraInferior}
      </main>
    </DeslizarParaActualizar>
  );
}
