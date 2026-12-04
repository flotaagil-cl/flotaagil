import type { ReactNode } from 'react';
import estilos from './AvisoDesplegable.module.css';
import { Icono } from './Icono';

interface Props {
  /** Texto visible en la barra cerrada (ej. «3 avisos · Ver»). */
  resumen: string;
  /** En escritorio se ajusta al contenido (`fit-content`); en móvil ocupa todo el ancho. */
  compactoEnEscritorio?: boolean;
  /** Contenido desplegable al abrir el aviso. */
  children: ReactNode;
  className?: string;
}

/**
 * Alerta amarilla desplegable (<details>) reutilizable del panel.
 * Mantiene diseño compacto en altura y se contrae al contenido en escritorio cuando `compactoEnEscritorio` está activo.
 */
export function AvisoDesplegable({ resumen, compactoEnEscritorio = false, children, className }: Props) {
  return (
    <details className={[estilos.aviso, compactoEnEscritorio && estilos.compacto, className].filter(Boolean).join(' ')}>
      <summary className={estilos.resumen}>
        <Icono nombre="alerta" tamano={15} className={estilos.icono} />
        <span className={estilos.textoResumen}>{resumen}</span>
        <Icono nombre="abajo" tamano={15} className={estilos.flecha} />
      </summary>
      <div className={estilos.cuerpo}>{children}</div>
    </details>
  );
}
