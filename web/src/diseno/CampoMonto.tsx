import { useId, useState, type ReactNode } from 'react';
import c from './controles.module.css';
import e from './diseno.module.css';
import { textoMonto } from './monto';

interface Props {
  etiqueta: string;
  valor: number | null;
  /** Recibe el entero (o null si se vacía): nunca el texto con formato. */
  onCambiar: (valor: number | null) => void;
  onBlur?: () => void;
  /** Texto de ejemplo cuando está vacío (por ejemplo, «Sin mínimo»). */
  placeholder?: string;
  error?: string;
  ayuda?: ReactNode;
  id?: string;
  /** Sin etiqueta visible (en una tabla): la etiqueta queda solo para el lector de pantalla. */
  etiquetaOculta?: boolean;
  disabled?: boolean;
}

/** Monto en pesos: muestra «$23.000» mientras se tipea y entrega un entero. Solo acepta dígitos. */
export function CampoMonto({ etiqueta, valor, onCambiar, onBlur, placeholder, error, ayuda, id, etiquetaOculta, disabled }: Props) {
  const generado = useId();
  const idCampo = id ?? generado;
  const [enfocado, setEnfocado] = useState(false);
  const describe = [ayuda ? `${idCampo}-ayuda` : null, error ? `${idCampo}-error` : null].filter(Boolean).join(' ');
  return (
    <div className={e.campo}>
      <label htmlFor={idCampo} className={etiquetaOculta ? c.soloLector : e.etiqueta}>
        {etiqueta}
      </label>
      <div className={e.control}>
        <input
          id={idCampo}
          className={e.entrada}
          inputMode="numeric"
          autoComplete="off"
          value={textoMonto(valor)}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describe || undefined}
          data-enfocado={enfocado || undefined}
          onFocus={() => setEnfocado(true)}
          onBlur={() => {
            setEnfocado(false);
            onBlur?.();
          }}
          onChange={(evento) => {
            const digitos = evento.target.value.replace(/\D/g, '').slice(0, 9);
            onCambiar(digitos ? Number(digitos) : null);
          }}
        />
      </div>
      {ayuda && (
        <p id={`${idCampo}-ayuda`} className={e.ayuda}>
          {ayuda}
        </p>
      )}
      {error && (
        <p id={`${idCampo}-error`} className={e.errorCampo} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
