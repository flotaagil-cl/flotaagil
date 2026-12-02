/**
 * Flujo de la app: login (canal app) → cambio de la contraseña temporal si corresponde (DC-14) → consentimiento
 * de ubicación (RN-18) → inicio. El GPS corre solo en turno y con consentimiento; se detiene al cerrar sesión.
 */

import { App as AppNativa } from '@capacitor/app';
import { useCallback, useEffect, useRef, useState } from 'react';
import { manejarAtras } from './atras';
import type { MensajeChat } from './chat/canal';
import { BarraInferior, type TabPrincipal } from './componentes/BarraInferior';
import { Icono } from './componentes/Icono';
import { alertar, pedirPermisoDeNotificaciones, sonarMensaje } from './conductor/alerta';
import type { EstadoCanal } from './conductor/canal';
import type { Accion } from './conductor/ejecucion';
import { Recarga } from './conductor/recarga';
import type { EstadoEnvio } from './gps/envio';
import { abrirAjustes } from './gps/rastreo';
import type { EstadoRastreo } from './gps/turno';
import type { ViajeActivo } from './navegacion';
import type { Pago } from './pantallas/AvanceViaje';
import { CambiarMiPassword, CambiarPassword } from './pantallas/CambiarPassword';
import { Chat, type ConversacionChat } from './pantallas/Chat';
import { Consentimiento } from './pantallas/Consentimiento';
import { Cuenta } from './pantallas/Cuenta';
import { GuiaBateria } from './pantallas/GuiaBateria';
import { Inicio } from './pantallas/Inicio';
import { Login } from './pantallas/Login';
import { MiTurno, type ResumenDelTurno } from './pantallas/MiTurno';
import { modoDeRastreo, type Perfil } from './perfil';
import { api, canal, canalChat, cola, rastreador, sesion } from './servicios';
import { ErrorApi, SinRed, type EstadoSesion } from './sesion/sesion';
import type { Cobro } from './conductor/cobro';
import type { ServicioCobro } from './conductor/cobro';

/** HU-69: cada cuánto se relee el viaje mientras tenga un vuelo de llegada (el monitoreo consulta cada 5–15 min). */
const VUELO_REFRESCO_MS = 60_000;

export default function App() {
  const [estado, setEstado] = useState<EstadoSesion>(sesion.estado);
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [viaje, setViaje] = useState<ViajeActivo | null>(null);
  const [fallaPerfil, setFallaPerfil] = useState<string | null>(null);
  const [envio, setEnvio] = useState<EstadoEnvio>(cola.estado);
  const [rastreo, setRastreo] = useState<EstadoRastreo>(rastreador.estado);
  const [enVivo, setEnVivo] = useState<EstadoCanal>(canal.estado);
  const [vista, setVista] = useState<TabPrincipal>('inicio');
  // HU-74 (DC-78): cambiar la contraseña desde Cuenta.
  const [enPassword, setEnPassword] = useState(false);
  const [enBateria, setEnBateria] = useState(false);
  const [asignacionOculta, setAsignacionOculta] = useState<number | null>(null);
  const [noLeidos, setNoLeidos] = useState(0);
  const [avisoChat, setAvisoChat] = useState<MensajeChat | null>(null);
  const cargarMiTurno = useCallback(() => api.pedir<ResumenDelTurno>('GET', '/api/app/mi-turno/'), []);
  const pedirChat = useCallback(<T,>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown) => api.pedir<T>(metodo, ruta, cuerpo), []);

  useEffect(() => sesion.suscribir(setEstado), []);
  useEffect(() => cola.suscribir(setEnvio), []);
  useEffect(() => rastreador.suscribir(setRastreo), []);
  useEffect(() => canal.suscribir(setEnVivo), []);
  // HU-14: alerta sonora y vibración; notificación del sistema si la app no está a la vista.
  useEffect(() => canal.alRecibirAsignacion((asignacion) => void alertar(asignacion, document.hidden)), []);
  // Botón o gesto físico «Atrás» de Android: vuelve un nivel o minimiza la app si está en el Inicio.
  useEffect(() => {
    const escucha = AppNativa.addListener('backButton', () => {
      if (!manejarAtras()) void AppNativa.minimizeApp();
    });
    return () => {
      void escucha.then((e) => e.remove());
    };
  }, []);
  useEffect(() => {
    void sesion.iniciar();
  }, []);

  const activa = estado.fase === 'activa';

  // Perfil y viaje activo: gana la última lectura y, si falla o no responde, se reintenta sola.
  const [recarga] = useState(
    () =>
      new Recarga(
        () =>
          Promise.all([
            api.pedir<Perfil>('GET', '/api/app/perfil/'),
            api.pedir<{ viaje: ViajeActivo | null }>('GET', '/api/app/viaje-activo/'),
          ]),
        ([nuevo, activo]) => {
          setPerfil(nuevo);
          setViaje(activo.viaje);
          setFallaPerfil(null);
        },
        (error) => {
          setFallaPerfil(error instanceof SinRed ? 'Sin conexión con el servidor.' : 'No se pudo cargar tu información.');
        },
      ),
  );
  const cargarPerfil = useCallback(() => recarga.recargar(), [recarga]);

  // Perfil al entrar y al volver a la app (otro dispositivo o el panel pudo cambiar el estado).
  useEffect(() => {
    if (!activa) return;
    recarga.iniciar();
    void cargarPerfil();
    const escucha = AppNativa.addListener('resume', () => void cargarPerfil());
    return () => {
      recarga.detener();
      void escucha.then((e) => e.remove());
    };
  }, [activa, cargarPerfil, recarga]);

  // HU-69: con un vuelo de llegada por delante, el viaje se relee cada minuto para mostrar su estado o demora.
  const conVuelo = Boolean(viaje?.detalle_vuelo) && viaje?.estado !== 'PASAJERO_A_BORDO';
  useEffect(() => {
    if (!activa || !conVuelo) return;
    const reloj = window.setInterval(() => void cargarPerfil(), VUELO_REFRESCO_MS);
    return () => window.clearInterval(reloj);
  }, [activa, conVuelo, cargarPerfil]);

  // Si el backend dice que ya no está en turno o no hay consentimiento, se recarga el perfil (y se detiene).
  useEffect(() => {
    if (envio.detenido) void cargarPerfil();
  }, [envio.detenido, cargarPerfil]);

  // El canal en vivo corre mientras haya sesión activa; las notificaciones se piden al entrar.
  useEffect(() => {
    if (!activa) return;
    void pedirPermisoDeNotificaciones();
    canal.iniciar();
    return () => canal.detener();
  }, [activa]);

  // CC-19: chat en vivo mientras hay sesión; el botón del inicio muestra los no leídos.
  const contarNoLeidos = useCallback(
    () =>
      api.pedir<ConversacionChat[]>('GET', '/api/chat/conversaciones/').then(
        (lista) => setNoLeidos(Array.isArray(lista) ? lista.reduce((total, c) => total + c.no_leidos, 0) : 0),
        () => undefined,
      ),
    [],
  );
  useEffect(() => {
    if (!activa) return;
    canalChat.iniciar();
    void contarNoLeidos();
    const quitar = canalChat.alEvento(() => void contarNoLeidos());
    return () => {
      quitar();
      canalChat.detener();
    };
  }, [activa, contarNoLeidos]);

  // HU-63: aviso con sonido por cada mensaje ajeno; fuera del chat queda en el inicio hasta abrirlo.
  useEffect(
    () =>
      canalChat.alEvento((evento) => {
        if (evento.tipo !== 'mensaje' || evento.mensaje.propio) return;
        sonarMensaje();
        if (vista !== 'chat') setAvisoChat(evento.mensaje);
      }),
    [vista],
  );

  // Al asignarse un viaje (por WebSocket o al recargar perfil) se vuelve al Inicio.
  const asignacionBruta = enVivo.asignacion ?? perfil?.asignacion_pendiente ?? null;
  const asignacion = asignacionBruta && asignacionOculta !== asignacionBruta.asignacion ? asignacionBruta : null;
  const asignacionId = asignacion?.asignacion ?? null;
  useEffect(() => {
    if (asignacionId === null) return;
    setVista('inicio');
    setEnPassword(false);
    setEnBateria(false);
  }, [asignacionId]);

  // Si llega un aviso por WebSocket, recarga el perfil para mantener estado/fila al día.
  const wsAsignacionId = enVivo.asignacion?.asignacion ?? null;
  useEffect(() => {
    if (wsAsignacionId !== null) void cargarPerfil();
  }, [wsAsignacionId, cargarPerfil]);

  // HU-16: EN_ZONA automático o cancelación desde el panel. Al reconectarse tras una caída también relee.
  const conectadoAntes = useRef(false);
  useEffect(() => canal.alCambiarViaje(() => void cargarPerfil()), [cargarPerfil]);
  useEffect(() => {
    if (!activa) {
      conectadoAntes.current = false;
      return;
    }
    if (!enVivo.conectado) return;
    if (conectadoAntes.current) void cargarPerfil();
    conectadoAntes.current = true;
  }, [activa, enVivo.conectado, cargarPerfil]);

  const modo = activa ? modoDeRastreo(perfil) : null;
  useEffect(() => {
    if (modo) void rastreador.iniciar(modo);
    else void rastreador.detener();
  }, [modo]);

  // Si faltaba permiso o falló el GPS, reintenta al volver a la app (p. ej. desde Ajustes) o al refrescar.
  const reintentarRastreo = useCallback(() => {
    if (modo && rastreador.estado.error) void rastreador.reintentar();
  }, [modo]);

  useEffect(() => {
    if (!modo) return;
    const escucha = AppNativa.addListener('resume', reintentarRastreo);
    return () => {
      void escucha.then((e) => e.remove());
    };
  }, [modo, reintentarRastreo]);

  const actualizarTodo = useCallback(
    () => (reintentarRastreo(), Promise.all([cargarPerfil(), contarNoLeidos()])),
    [cargarPerfil, contarNoLeidos, reintentarRastreo],
  );

  function irA(destino: TabPrincipal) {
    if (vista === 'chat' && destino !== 'chat') void contarNoLeidos();
    if (destino === 'chat') setAvisoChat(null);
    setVista(destino);
  }

  /** HU-13: Disponible (con el vehículo del turno) o No disponible. Devuelve el mensaje de error o null. */
  async function cambiarTurno(estado: 'DISPONIBLE' | 'NO_DISPONIBLE', vehiculo?: number): Promise<string | null> {
    try {
      setPerfil(await api.pedir<Perfil>('POST', '/api/app/turno/', { estado, ...(vehiculo && { vehiculo }) }));
      return null;
    } catch (error) {
      if (error instanceof SinRed) return 'No se pudo conectar con el servidor. Intenta de nuevo.';
      if (error instanceof ErrorApi && error.estado === 409) {
        void cargarPerfil();
        return error.message;
      }
      return 'No se pudo cambiar el estado.';
    }
  }

  /** HU-15: aceptar o rechazar dentro de los 60 s. Devuelve el mensaje de error o null. */
  async function responderAsignacion(id: number, aceptar: boolean): Promise<string | null> {
    try {
      await api.pedir('POST', `/api/app/asignaciones/${id}/${aceptar ? 'aceptar' : 'rechazar'}/`);
      canal.olvidar(id);
      setPerfil((p) => (p?.asignacion_pendiente?.asignacion === id ? { ...p, asignacion_pendiente: null } : p));
      void cargarPerfil();
      return null;
    } catch (error) {
      // Sin respuesta no se sabe si llegó: se vuelve a leer para mostrar lo que hay en el servidor.
      void cargarPerfil();
      if (error instanceof SinRed) return 'No se pudo conectar con el servidor. Intenta de nuevo.';
      if (error instanceof ErrorApi && error.estado === 409) {
        canal.olvidar(id);
        setPerfil((p) => (p?.asignacion_pendiente?.asignacion === id ? { ...p, asignacion_pendiente: null } : p));
        return error.message;
      }
      return 'No se pudo registrar tu respuesta.';
    }
  }

  function ocultarAsignacion(id: number) {
    setAsignacionOculta(id);
    canal.olvidar(id);
    setPerfil((p) => (p?.asignacion_pendiente?.asignacion === id ? { ...p, asignacion_pendiente: null } : p));
  }

  /** HU-16: paso siguiente del viaje en curso. Devuelve el mensaje de error o null. */
  async function avanzarViaje(accion: Accion | 'finalizar', pago?: Pago): Promise<string | null> {
    if (!viaje) return null;
    try {
      await api.pedir('POST', `/api/app/viajes/${viaje.id}/${accion}/`, pago);
      await cargarPerfil();
      return null;
    } catch (error) {
      // Sin respuesta no se sabe si llegó, y con 409 el viaje cambió por otro lado: se muestra lo que hay ahora.
      void cargarPerfil();
      if (error instanceof SinRed) return 'No se pudo conectar con el servidor. Intenta de nuevo.';
      if (error instanceof ErrorApi && error.estado === 409) return error.message;
      return 'No se pudo registrar el cambio.';
    }
  }

  /** CC-28 (HU-86): precio final con los km del GPS y foto del comprobante de un peaje o un ajuste. */
  const servicioCobro: ServicioCobro = {
    async calcularPrecioFinal() {
      if (!viaje) return null;
      try {
        const respuesta = await api.pedir<{ cobro: Cobro | null }>('POST', `/api/app/viajes/${viaje.id}/precio-final/`);
        return respuesta.cobro;
      } catch (error) {
        if (error instanceof SinRed) return 'No se pudo conectar con el servidor. Intenta de nuevo.';
        return 'No se pudo calcular el precio. Intenta de nuevo.';
      }
    },
    async subirFoto(archivo: File) {
      if (!viaje) throw new Error('No hay un viaje en curso.');
      const formulario = new FormData();
      formulario.append('archivo', archivo);
      try {
        const respuesta = await api.subir<{ comprobante: string }>(`/api/app/viajes/${viaje.id}/comprobante/`, formulario);
        return respuesta.comprobante;
      } catch (error) {
        if (error instanceof SinRed) throw new Error('No se pudo conectar con el servidor. Intenta de nuevo.');
        const detalle = error instanceof ErrorApi ? (error.cuerpo?.archivo as string[] | undefined)?.[0] : undefined;
        throw new Error(detalle ?? 'No se pudo subir la foto.');
      }
    },
  };

  async function cerrarSesion() {
    canal.detener();
    canalChat.detener();
    setVista('inicio');
    setEnPassword(false);
    setEnBateria(false);
    await rastreador.detener();
    cola.vaciarSinEnviar();
    setPerfil(null);
    setViaje(null);
    await sesion.logout();
  }

  if (estado.fase === 'cargando') {
    return (
      <main className="app-pantalla estado-pantalla">
        <div className="estado-cargando">
          <span className="carga-giro" aria-hidden="true" />
          <p>Cargando…</p>
        </div>
      </main>
    );
  }
  if (estado.fase === 'sin_sesion') return <Login sesion={sesion} motivo={estado.motivo} />;
  if (estado.fase === 'cambio_pendiente') return <CambiarPassword sesion={sesion} nombre={estado.usuario.nombre} />;
  if (!perfil) {
    return (
      <main className="app-pantalla estado-pantalla">
        {fallaPerfil ? (
          <div className="app-cuerpo estado-error-cuerpo">
            <div className="error alerta-bloque" role="alert">
              <Icono nombre="alerta" tamano={18} />
              <div className="alerta-cuerpo">
                <p className="alerta-texto">{fallaPerfil}</p>
                <button type="button" className="alerta-accion" onClick={() => void cargarPerfil()}>
                  Reintentar
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="estado-cargando">
            <span className="carga-giro" aria-hidden="true" />
            <p>Cargando…</p>
          </div>
        )}
      </main>
    );
  }
  if (!perfil.consentimiento_gps_en) {
    return (
      <Consentimiento
        alAceptar={async () => setPerfil(await api.pedir<Perfil>('POST', '/api/app/consentimiento/'))}
        cerrarSesion={() => void cerrarSesion()}
      />
    );
  }
  if (enPassword) return <CambiarMiPassword sesion={sesion} volver={() => setEnPassword(false)} />;
  if (enBateria) return <GuiaBateria abrirAjustes={() => void abrirAjustes()} volver={() => setEnBateria(false)} />;

  const barraInferior = <BarraInferior activo={vista} noLeidos={noLeidos} irA={irA} />;

  if (vista === 'mi_turno') {
    return <MiTurno cargar={cargarMiTurno} volver={() => irA('inicio')} barraInferior={barraInferior} />;
  }
  if (vista === 'chat') {
    return (
      <Chat
        pedir={pedirChat}
        canal={canalChat}
        enViaje={viaje !== null}
        viajeId={viaje?.id ?? null}
        volver={() => irA('inicio')}
        barraInferior={barraInferior}
      />
    );
  }
  if (vista === 'cuenta') {
    return (
      <Cuenta
        usuario={estado.usuario}
        perfil={perfil}
        volver={() => irA('inicio')}
        verPassword={() => setEnPassword(true)}
        verBateria={() => setEnBateria(true)}
        cerrarSesion={() => void cerrarSesion()}
        barraInferior={barraInferior}
      />
    );
  }
  return (
    <Inicio
      usuario={estado.usuario}
      perfil={perfil}
      viaje={viaje}
      avanzar={avanzarViaje}
      servicioCobro={servicioCobro}
      asignacion={asignacion}
      responder={responderAsignacion}
      ocultarAsignacion={ocultarAsignacion}
      envio={envio}
      rastreo={rastreo}
      cambiarTurno={cambiarTurno}
      actualizar={actualizarTodo}
      verChat={() => irA('chat')}
      verBateria={() => setEnBateria(true)}
      avisoChat={avisoChat}
      abrirAjustes={() => void abrirAjustes()}
      barraInferior={barraInferior}
    />
  );
}
