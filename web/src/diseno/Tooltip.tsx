import { useEffect, useId, useState, type ReactNode } from 'react';
import c from './controles.module.css';

interface Props {
  /** Lo que explica el control (corto: una o dos líneas). */
  texto: string;
  /** El control, con las props que lo asocian a la burbuja (`aria-describedby`). */
  children: (props: { 'aria-describedby': string }) => ReactNode;
}

/**
 * Burbuja de ayuda accesible: aparece al pasar el mouse o al enfocar con el teclado, y Esc la cierra. El texto
 * queda asociado al control con aria-describedby, así el lector de pantalla lo lee aunque no se vea.
 */
export function Tooltip({ texto, children }: Props) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const tecla = (evento: KeyboardEvent) => evento.key === 'Escape' && setVisible(false);
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [visible]);
  return (
    <span
      className={c.tooltip}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children({ 'aria-describedby': id })}
      <span id={id} role="tooltip" className={c.burbuja} data-visible={visible}>
        {texto}
      </span>
    </span>
  );
}
