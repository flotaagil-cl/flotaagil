import { useEffect, useState, type ReactNode } from 'react';
import { useAtras } from '../atras';
import { Icono } from '../componentes/Icono';
import { Marca } from '../componentes/Marca';
import type { Perfil } from '../perfil';
import type { Usuario } from '../sesion/sesion';

interface Props {
  usuario: Usuario;
  perfil: Perfil;
  volver: () => void;
  verPassword: () => void;
  verBateria: () => void;
  cerrarSesion: () => void;
  barraInferior?: ReactNode;
}

/**
 * Pestaña Cuenta: resume conductor/vehículos y agrupa ajustes poco frecuentes (batería GPS, contraseña y cierre de sesión).
 */
export function Cuenta({ usuario, perfil, volver, verPassword, verBateria, cerrarSesion, barraInferior }: Props) {
  const [confirmarSalida, setConfirmarSalida] = useState(false);
  const enTurno = perfil.estado !== 'NO_DISPONIBLE';

  useAtras(volver);

  useEffect(() => {
    if (!confirmarSalida) return;
    const alTecla = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape') setConfirmarSalida(false);
    };
    window.addEventListener('keydown', alTecla);
    return () => window.removeEventListener('keydown', alTecla);
  }, [confirmarSalida]);

  return (
    <main className="app-pantalla">
      <header className="app-barra">
        <div className="barra-marca">
          <Marca clase="barra-logo" tamano={20} />
          <div className="barra-titulos">
            <h1>Cuenta</h1>
            <p className="barra-subtitulo">{usuario.empresa.apariencia?.nombre_marca || usuario.empresa.razon_social}</p>
          </div>
        </div>
      </header>

      <div className={barraInferior ? 'app-cuerpo app-cuerpo-con-barra' : 'app-cuerpo'}>
        <section className="tarjeta">
          <div className="tarjeta-cabecera">
            <span className="tarjeta-icono">
              <Icono nombre="usuario" tamano={18} />
            </span>
            <h2>Mis datos</h2>
          </div>
          <dl className="lista-datos">
            <dt>Conductor</dt>
            <dd>{usuario.nombre}</dd>
            <dt>Correo</dt>
            <dd>{usuario.email}</dd>
            <dt>Vehículo activo</dt>
            <dd>{perfil.vehiculo_activo?.patente ?? 'Sin declarar'}</dd>
          </dl>
        </section>

        <section className="tarjeta cuenta-opciones" aria-label="Opciones de la cuenta">
          <button type="button" className="cuenta-opcion" aria-labelledby="cuenta-bateria-titulo" aria-describedby="cuenta-bateria-desc" onClick={verBateria}>
            <span className="tarjeta-icono">
              <Icono nombre="bateria" tamano={18} />
            </span>
            <span className="cuenta-opcion-texto">
              <strong id="cuenta-bateria-titulo">Para que el GPS no se corte</strong>
              <span id="cuenta-bateria-desc" className="secundario">
                Ahorro de batería y permisos en Android
              </span>
            </span>
            <Icono nombre="derecha" tamano={18} className="lista-flecha" />
          </button>

          <button type="button" className="cuenta-opcion" aria-labelledby="cuenta-clave-titulo" aria-describedby="cuenta-clave-desc" onClick={verPassword}>
            <span className="tarjeta-icono">
              <Icono nombre="llave" tamano={18} />
            </span>
            <span className="cuenta-opcion-texto">
              <strong id="cuenta-clave-titulo">Cambiar contraseña</strong>
              <span id="cuenta-clave-desc" className="secundario">
                Actualiza tu clave de acceso
              </span>
            </span>
            <Icono nombre="derecha" tamano={18} className="lista-flecha" />
          </button>

          <button
            type="button"
            className="cuenta-opcion cuenta-opcion-peligro"
            aria-labelledby="cuenta-salir-titulo"
            aria-describedby="cuenta-salir-desc"
            onClick={() => setConfirmarSalida(true)}
          >
            <span className="tarjeta-icono cuenta-icono-peligro">
              <Icono nombre="salir" tamano={18} />
            </span>
            <span className="cuenta-opcion-texto">
              <strong id="cuenta-salir-titulo">Cerrar sesión</strong>
              <span id="cuenta-salir-desc" className="secundario">
                {enTurno ? 'Termina el turno y detiene el GPS' : 'Salir de esta cuenta'}
              </span>
            </span>
            <Icono nombre="derecha" tamano={18} className="lista-flecha" />
          </button>
        </section>
      </div>

      {barraInferior}

      {confirmarSalida && (
        <div className="modal-fondo" role="presentation" onClick={() => setConfirmarSalida(false)}>
          <div
            className="modal-tarjeta"
            role="dialog"
            aria-modal="true"
            aria-labelledby="titulo-cerrar-sesion"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="titulo-cerrar-sesion">¿Cerrar sesión?</h2>
            <p className="secundario">
              {enTurno
                ? 'Al salir pasarás a No disponible y se detendrá el registro de ubicación.'
                : 'Tendrás que ingresar de nuevo para recibir viajes.'}
            </p>
            <div className="modal-acciones">
              <button type="button" onClick={() => setConfirmarSalida(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="modal-peligro"
                onClick={() => {
                  setConfirmarSalida(false);
                  cerrarSesion();
                }}
              >
                Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
