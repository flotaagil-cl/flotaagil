import type { ComponentProps } from 'react';
import { Boton as BotonBase } from '../diseno/Boton';

/** Botón con proporciones compactas del panel (CC-20) para las pantallas de Tarifas. */
export function Boton({ tamano = 'panel', ...props }: ComponentProps<typeof BotonBase>) {
  return <BotonBase tamano={tamano} {...props} />;
}
