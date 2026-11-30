import { useEffect, useRef } from 'react';
import estilos from '../componentes/panel.module.css';
import { iniciales } from '../diseno/clases';
import { Icono } from '../diseno/Icono';
import type { UsuarioPanel } from './api';
import u from './usuarios.module.css';

interface Props {
  usuario: UsuarioPanel;
  accion: 'desactivar' | 'restablecer';
  esYo: boolean;
  pendiente: boolean;
  alConfirmar: () => void;
  alCerrar: () => void;
}

/** Confirmación modal para desactivar una cuenta o generar una contraseña temporal (HU-36). */
export function DialogoConfirmacionUsuario({ usuario, accion, esYo, pendiente, alConfirmar, alCerrar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const esDesactivar = accion === 'desactivar';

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

  const mensaje = esDesactivar
    ? `${usuario.nombre} no podrá entrar al panel y sus sesiones activas se cerrarán al instante.`
    : esYo
      ? 'Se generará una contraseña temporal para tu cuenta y se cerrarán tus sesiones activas. Cópiala antes de cerrar el aviso para poder volver a ingresar y definir una nueva contraseña.'
      : `Se generará una contraseña temporal para ${usuario.nombre} (válida por 72 horas) y se cerrarán sus sesiones activas. Deberá cambiarla al ingresar.`;

  return (
    <dialog
      ref={dialogo}
      role="alertdialog"
      className={`${estilos.dialogo} ${u.dialogoConfirmacion}`}
      aria-labelledby="titulo-confirmar-usuario"
      aria-describedby="pregunta-usuario"
      onCancel={(evento) => {
        evento.preventDefault();
        if (!pendiente) alCerrar();
      }}
      onMouseDown={(evento) => {
        if (evento.target === evento.currentTarget && !pendiente) alCerrar();
      }}
    >
      <div className={u.contenidoConfirmacion}>
        <div className={u.cabeceraDialogo}>
          <div className={u.tituloDialogoBloque}>
            <div className={u.iconoDialogo} data-tono="peligro" aria-hidden="true">
              <Icono nombre={esDesactivar ? 'alerta' : 'llave'} tamano={20} />
            </div>
            <div>
              <h2 id="titulo-confirmar-usuario">{esDesactivar ? 'Desactivar cuenta' : 'Restablecer contraseña'}</h2>
            </div>
          </div>
          <button type="button" className={u.botonCerrarDialogo} aria-label="Cerrar" disabled={pendiente} onClick={alCerrar}>
            <Icono nombre="cerrar" tamano={18} />
          </button>
        </div>

        <div className={u.tarjetaResumenConfirmacion}>
          <span className={u.avatar} aria-hidden="true">
            {iniciales(usuario.nombre)}
          </span>
          <div className={u.identidadUsuario}>
            <div className={u.nombreFila}>
              <span className={u.nombreUsuario}>{usuario.nombre}</span>
              {esYo && <span className={u.etiquetaTu}>Tú</span>}
            </div>
            <span className={u.correoUsuario}>{usuario.email}</span>
          </div>
        </div>

        <p id="pregunta-usuario" className={u.preguntaConfirmacion}>
          {mensaje}
        </p>

        <div className={u.pieDialogo}>
          <button type="button" className={estilos.botonSecundario} disabled={pendiente} onClick={alCerrar}>
            Cancelar
          </button>
          <button type="button" className={estilos.botonPeligro} disabled={pendiente} onClick={alConfirmar}>
            {pendiente ? 'Procesando…' : esDesactivar ? 'Desactivar' : 'Restablecer'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
