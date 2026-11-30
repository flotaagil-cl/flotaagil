import { useEffect, useRef } from 'react';
import panel from '../componentes/panel.module.css';
import { Icono } from '../diseno/Icono';
import c from './apariencia.module.css';

export type AccionConfirmacionApariencia = 'quitarLogo' | 'restablecerTiffany';

interface Props {
  accion: AccionConfirmacionApariencia;
  iniciales: string;
  pendiente: boolean;
  alConfirmar: () => void;
  alCerrar: () => void;
}

/** Modal de confirmación para acciones inmediatas y auditadas de Apariencia (quitar logo o restablecer paleta). */
export function DialogoConfirmacionApariencia({ accion, iniciales, pendiente, alConfirmar, alCerrar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const esQuitarLogo = accion === 'quitarLogo';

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

  const titulo = esQuitarLogo ? 'Quitar logo propio' : 'Restablecer a Tiffany';
  const mensaje = esQuitarLogo
    ? `Se eliminará el logo actual de la empresa en el panel, el portal, la app y los correos. ${
        iniciales ? `Mientras tanto se mostrarán las iniciales ${iniciales}.` : 'Mientras tanto se usará el logo de FlotaÁgil.'
      }`
    : 'Se aplicará de inmediato la paleta predeterminada (Tiffany) en toda tu empresa y quedará registrado en la auditoría. Los cambios en nombre, iniciales o logo no se perderán.';

  return (
    <dialog
      ref={dialogo}
      role="alertdialog"
      className={`${panel.dialogo} ${c.dialogoConfirmacion}`}
      aria-labelledby="titulo-confirmar-apariencia"
      aria-describedby="descripcion-confirmar-apariencia"
      onCancel={(evento) => {
        evento.preventDefault();
        if (!pendiente) alCerrar();
      }}
      onMouseDown={(evento) => {
        if (evento.target === evento.currentTarget && !pendiente) alCerrar();
      }}
    >
      <div className={c.contenidoConfirmacion}>
        <div className={c.cabeceraDialogo}>
          <div className={c.tituloDialogoBloque}>
            <div className={c.iconoDialogo} data-tono={esQuitarLogo ? 'peligro' : 'info'} aria-hidden="true">
              <Icono nombre={esQuitarLogo ? 'basurero' : 'paleta'} tamano={20} />
            </div>
            <h2 id="titulo-confirmar-apariencia">{titulo}</h2>
          </div>
          <button type="button" className={c.botonCerrarDialogo} aria-label="Cerrar" disabled={pendiente} onClick={alCerrar}>
            <Icono nombre="cerrar" tamano={18} />
          </button>
        </div>

        <p id="descripcion-confirmar-apariencia" className={c.preguntaConfirmacion}>
          {mensaje}
        </p>

        <div className={c.pieDialogo}>
          <button type="button" className={panel.botonSecundario} disabled={pendiente} onClick={alCerrar}>
            Cancelar
          </button>
          <button
            type="button"
            className={esQuitarLogo ? panel.botonPeligro : panel.boton}
            disabled={pendiente}
            onClick={alConfirmar}
          >
            {pendiente ? 'Procesando…' : esQuitarLogo ? 'Quitar logo' : 'Restablecer'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
