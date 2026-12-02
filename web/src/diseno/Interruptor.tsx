import c from './controles.module.css';

interface Props {
  /** Qué se activa (nombre accesible): «Recargo Nocturno», «Mostrar al pasajero lo que se le cobrará». */
  etiqueta: string;
  activo: boolean;
  onCambiar: (activo: boolean) => void;
  /** Textos del estado; por defecto «Activo» e «Inactivo». */
  textos?: [encendido: string, apagado: string];
  /** Muestra la etiqueta junto al interruptor (si no, queda solo para el lector de pantalla). */
  etiquetaVisible?: boolean;
  disabled?: boolean;
}

/** Interruptor (role="switch") con el estado escrito, no solo con color (CC-27). Zona táctil de 44 px. */
export function Interruptor({ etiqueta, activo, onCambiar, textos = ['Activo', 'Inactivo'], etiquetaVisible, disabled }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiquetaVisible ? undefined : etiqueta}
      disabled={disabled}
      className={c.interruptor}
      onClick={() => onCambiar(!activo)}
    >
      <span className={c.riel} aria-hidden="true">
        <span className={c.perilla} />
      </span>
      {etiquetaVisible && <span className={c.etiquetaInterruptor}>{etiqueta}</span>}
      <span className={c.estadoInterruptor} aria-hidden={etiquetaVisible ? undefined : true}>
        {activo ? textos[0] : textos[1]}
      </span>
    </button>
  );
}
