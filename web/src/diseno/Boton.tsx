import type { ComponentProps } from 'react';
import { claseBoton, type TamanoBoton, type VarianteBoton } from './clases';

interface Props extends ComponentProps<'button'> {
  variante?: VarianteBoton;
  /** «panel»: altura y padding compactos (CC-20); «portal»: botones amplios B2C. */
  tamano?: TamanoBoton;
  /** Ocupa todo el ancho (formularios del portal). */
  ancho?: boolean;
  /** Mientras se envía: queda deshabilitado y lo anuncia. */
  cargando?: boolean;
}

export function Boton({ variante = 'principal', tamano = 'portal', ancho = false, cargando = false, type = 'button', className, disabled, ...resto }: Props) {
  return (
    <button
      type={type}
      className={[claseBoton(variante, ancho, tamano), className].filter(Boolean).join(' ')}
      disabled={disabled || cargando}
      aria-busy={cargando || undefined}
      {...resto}
    />
  );
}
