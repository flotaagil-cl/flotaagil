import { useAtras } from '../atras';
import { Icono } from '../componentes/Icono';

interface Props {
  abrirAjustes: () => void;
  volver: () => void;
}

const PASOS = [
  'Ajustes de la app → Ahorro de batería → Sin restricciones.',
  'Activa el inicio automático de la app.',
  'En apps recientes, deja la app con candado.',
  'Permiso de ubicación con ubicación precisa.',
] as const;

/**
 * Guía dedicada para evitar cierres del GPS en segundo plano en Android (maqueta 12, H-3).
 */
export function GuiaBateria({ abrirAjustes, volver }: Props) {
  useAtras(volver);

  return (
    <main className="app-pantalla">
      <header className="login-hero bateria-hero">
        <span className="login-circulo-grande" aria-hidden="true" />
        <button type="button" className="barra-atras bateria-atras" aria-label="Volver" onClick={volver}>
          <Icono nombre="atras" tamano={22} />
        </button>
        <h1>Para que el GPS no se corte</h1>
        <p className="login-subtitulo">Algunos teléfonos cierran la app para ahorrar batería. Hazlo una vez:</p>
      </header>

      <div className="app-cuerpo">
        <ol className="bateria-pasos">
          {PASOS.map((paso, indice) => (
            <li key={paso} className="bateria-paso">
              <span className="bateria-numero" aria-hidden="true">
                {indice + 1}
              </span>
              <span className="bateria-texto">{paso}</span>
            </li>
          ))}
        </ol>
      </div>

      <footer className="app-pie-barra">
        <button type="button" className="principal pie-boton-principal" onClick={abrirAjustes}>
          <Icono nombre="configuracion" tamano={18} />
          <span>Abrir ajustes del teléfono</span>
        </button>
        <button type="button" className="pie-boton-secundario" onClick={volver}>
          Listo
        </button>
      </footer>
    </main>
  );
}
