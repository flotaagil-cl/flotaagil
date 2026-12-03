import { useEffect, useId, useRef, useState } from 'react';
import c from './controles.module.css';

export interface OpcionMenu {
  texto: string;
  onSeleccionar: () => void;
  /** Acción destructiva (borrar, descartar): se muestra en rojo. */
  peligro?: boolean;
  deshabilitada?: boolean;
}

interface Props {
  /** Nombre accesible del botón (por ejemplo, «Más acciones de la regla Nocturno»). */
  etiqueta: string;
  opciones: OpcionMenu[];
  /** Texto visible del botón; sin él se muestra «⋯». */
  texto?: string;
}

/**
 * Menú de acciones («⋯» o «Más»): botón con aria-haspopup y lista role="menu". Flechas para moverse, Enter
 * para elegir, Esc o un clic afuera para cerrar; al cerrar, el foco vuelve al botón.
 */
export function MenuAcciones({ etiqueta, opciones, texto }: Props) {
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const [posicion, setPosicion] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 });
  const boton = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const calcular = () => {
      const rect = boton.current?.getBoundingClientRect();
      if (!rect) return;
      const derecha = Math.max(8, window.innerWidth - rect.right);
      const espacioAbajo = window.innerHeight - rect.bottom;
      if (espacioAbajo < 170 && rect.top > 170) {
        setPosicion({ bottom: window.innerHeight - rect.top + 4, right: derecha });
      } else {
        setPosicion({ top: rect.bottom + 4, right: derecha });
      }
    };
    calcular();
    lista.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const fuera = (evento: MouseEvent) => {
      if (!lista.current?.contains(evento.target as Node) && !boton.current?.contains(evento.target as Node)) {
        setAbierto(false);
      }
    };
    document.addEventListener('mousedown', fuera);
    window.addEventListener('resize', calcular);
    window.addEventListener('scroll', calcular, true);
    return () => {
      document.removeEventListener('mousedown', fuera);
      window.removeEventListener('resize', calcular);
      window.removeEventListener('scroll', calcular, true);
    };
  }, [abierto]);

  function cerrar() {
    setAbierto(false);
    boton.current?.focus();
  }

  function tecla(evento: React.KeyboardEvent) {
    const items = Array.from(lista.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []);
    const actual = items.indexOf(document.activeElement as HTMLButtonElement);
    if (evento.key === 'Escape') {
      evento.preventDefault();
      cerrar();
    } else if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault();
      const paso = evento.key === 'ArrowDown' ? 1 : -1;
      items[(actual + paso + items.length) % items.length]?.focus();
    } else if (evento.key === 'Tab') {
      setAbierto(false);
    }
  }

  return (
    <span className={c.menu}>
      <button
        ref={boton}
        type="button"
        className={texto ? c.botonMenuTexto : c.botonMenu}
        aria-label={texto ? undefined : etiqueta}
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-controls={abierto ? id : undefined}
        onClick={() => setAbierto((valor) => !valor)}
      >
        {texto ?? '⋯'}
        {texto && <span aria-hidden="true"> ▾</span>}
      </button>
      {abierto && (
        <ul ref={lista} id={id} role="menu" aria-label={etiqueta} className={c.listaMenu} style={posicion} onKeyDown={tecla}>
          {opciones.map((opcion) => (
            <li key={opcion.texto} role="none">
              <button
                type="button"
                role="menuitem"
                disabled={opcion.deshabilitada}
                data-peligro={opcion.peligro || undefined}
                onClick={() => {
                  cerrar();
                  opcion.onSeleccionar();
                }}
              >
                {opcion.texto}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
