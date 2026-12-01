import { Icono } from './Icono';

export type TabPrincipal = 'inicio' | 'mi_turno' | 'chat' | 'cuenta';

interface Props {
  activo: TabPrincipal;
  noLeidos: number;
  irA: (tab: TabPrincipal) => void;
}

/**
 * Barra inferior fija estilo Android con las 4 secciones principales: Inicio, Mi turno, Chat y Cuenta.
 */
export function BarraInferior({ activo, noLeidos, irA }: Props) {
  return (
    <nav className="barra-inferior" aria-label="Navegación principal">
      <div className="barra-inferior-grid">
        <button
          type="button"
          className={activo === 'inicio' ? 'nav-item activo' : 'nav-item'}
          aria-current={activo === 'inicio' ? 'page' : undefined}
          onClick={() => irA('inicio')}
        >
          <span className="nav-icono">
            <Icono nombre="inicio" tamano={22} />
          </span>
          <span className="nav-texto">Inicio</span>
        </button>

        <button
          type="button"
          className={activo === 'mi_turno' ? 'nav-item activo' : 'nav-item'}
          aria-current={activo === 'mi_turno' ? 'page' : undefined}
          onClick={() => irA('mi_turno')}
        >
          <span className="nav-icono">
            <Icono nombre="caja" tamano={22} />
          </span>
          <span className="nav-texto">Mi turno</span>
        </button>

        <button
          type="button"
          className={activo === 'chat' ? 'nav-item activo' : 'nav-item'}
          aria-current={activo === 'chat' ? 'page' : undefined}
          aria-label={noLeidos > 0 ? `Chat (${noLeidos} sin leer)` : 'Chat'}
          onClick={() => irA('chat')}
        >
          <span className="nav-icono">
            <Icono nombre="mensaje" tamano={22} />
            {noLeidos > 0 && (
              <span className="nav-badge" aria-hidden="true">
                {noLeidos}
              </span>
            )}
          </span>
          <span className="nav-texto" aria-hidden="true">
            Chat
          </span>
        </button>

        <button
          type="button"
          className={activo === 'cuenta' ? 'nav-item activo' : 'nav-item'}
          aria-current={activo === 'cuenta' ? 'page' : undefined}
          onClick={() => irA('cuenta')}
        >
          <span className="nav-icono">
            <Icono nombre="usuario" tamano={22} />
          </span>
          <span className="nav-texto">Cuenta</span>
        </button>
      </div>
    </nav>
  );
}
