/** CC-27 (HU-78) y CC-21: cómo se verán el portal, el panel, la app y los correos con la marca elegida. */

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import panel from '../componentes/panel.module.css';
import { Icono } from '../diseno/Icono';
import type { ClavePaleta } from '../diseno/paletas.generado';
import c from './apariencia.module.css';

interface Marcado {
  logo: string | null;
  iniciales: string;
  /** Nombre visible: el de marca o la razón social. */
  empresa: string;
}

type CanalPrevia = 'portal' | 'panel' | 'app' | 'correo';

const CANALES: { id: CanalPrevia; titulo: string }[] = [
  { id: 'portal', titulo: 'Portal' },
  { id: 'panel', titulo: 'Panel' },
  { id: 'app', titulo: 'App' },
  { id: 'correo', titulo: 'Correo' },
];

function Marca({ logo, iniciales, empresa }: Marcado) {
  return (
    <span className={c.marcado}>
      <span className={c.base}>
        {logo ? <img src={logo} alt={`Logo de ${empresa}`} /> : <strong>{iniciales || 'FlotaÁgil'}</strong>}
      </span>
      <span className={c.nombreMarca}>{empresa}</span>
    </span>
  );
}

/** Los estados conservan sus colores con cualquier paleta y llevan ícono y texto. */
function Estados() {
  return (
    <span className={c.estados}>
      <span className={`${panel.etiqueta} ${panel.pendiente}`}>
        <Icono nombre="reloj" tamano={12} className={panel.iconoEtiqueta} />
        Solicitado
      </span>
      <span className={`${panel.etiqueta} ${panel.curso}`}>
        <Icono nombre="volante" tamano={12} className={panel.iconoEtiqueta} />
        En camino
      </span>
      <span className={`${panel.etiqueta} ${panel.cancelado}`}>
        <Icono nombre="cerrar" tamano={12} className={panel.iconoEtiqueta} />
        Cancelado
      </span>
    </span>
  );
}

export function VistaPrevia({ paleta, ...marca }: Marcado & { paleta: ClavePaleta }) {
  const [canal, setCanal] = useState<CanalPrevia>('portal');
  const baseId = useId();
  const lista = useRef<HTMLDivElement>(null);

  function teclado(evento: KeyboardEvent) {
    const actual = CANALES.findIndex((item) => item.id === canal);
    const destino = {
      ArrowRight: (actual + 1) % CANALES.length,
      ArrowLeft: (actual - 1 + CANALES.length) % CANALES.length,
      Home: 0,
      End: CANALES.length - 1,
    }[evento.key];
    if (destino === undefined) return;
    evento.preventDefault();
    setCanal(CANALES[destino].id);
    lista.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[destino]?.focus();
  }

  return (
    <div className={c.escenarioPrevia} data-paleta={paleta} data-testid="vista-previa">
      <div ref={lista} role="tablist" aria-label="Canales de vista previa" className={c.tabsVista} onKeyDown={teclado}>
        {CANALES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${baseId}-${item.id}`}
            aria-selected={canal === item.id}
            aria-controls={`${baseId}-panel`}
            tabIndex={canal === item.id ? 0 : -1}
            className={c.tabVista}
            onClick={() => setCanal(item.id)}
          >
            {item.titulo}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-${canal}`}>
        {canal === 'portal' && (
          <figure className={c.vista}>
            <div className={c.pantalla}>
              <div className={c.hero}>
                <Marca {...marca} />
                <p>¿A dónde te llevamos?</p>
              </div>
              <div className={c.contenidoFalso}>
                <span className={c.destacadoFalso}>Seguimos tu vuelo por ti</span>
                <span className={c.campoFalso}>Dirección de recogida</span>
                <span className={`${c.botonFalso} ${c.botonFalsoAncho}`}>Pedir mi traslado</span>
                <Estados />
              </div>
            </div>
            <figcaption>Portal del pasajero y convenios. Los colores de estado se mantienen fijos.</figcaption>
          </figure>
        )}

        {canal === 'panel' && (
          <figure className={c.vista}>
            <div className={c.pantalla}>
              <div className={c.barraPanel}>
                <Marca {...marca} />
              </div>
              <div className={c.cuerpoPanel}>
                <ul className={c.menuFalso} aria-hidden="true">
                  <li data-activo="true">Reservas</li>
                  <li>Mapa</li>
                  <li>Conductores</li>
                </ul>
                <div className={c.contenidoFalso}>
                  <span className={c.botonFalso}>Nueva reserva</span>
                  <Estados />
                </div>
              </div>
            </div>
            <figcaption>Panel de operación (administradores y despachadores).</figcaption>
          </figure>
        )}

        {canal === 'app' && (
          <figure className={c.vista}>
            <div className={`${c.pantalla} ${c.telefono}`}>
              <div className={c.hero}>
                <Marca {...marca} />
              </div>
              <div className={c.contenidoFalso}>
                <span className={c.destacadoFalso}>Viaje en curso</span>
                <span className={`${c.botonFalso} ${c.botonFalsoAncho}`}>Voy en camino</span>
              </div>
            </div>
            <figcaption>App del conductor en Android.</figcaption>
          </figure>
        )}

        {canal === 'correo' && (
          <figure className={c.vista}>
            <div className={c.correoFondo}>
              <div className={c.correoTarjeta}>
                <div className={c.correoCabecera}>
                  <span className={c.base}>
                    {marca.logo ? (
                      <img src={marca.logo} alt={`Logo de ${marca.empresa}`} />
                    ) : (
                      <strong>{marca.iniciales || 'FlotaÁgil'}</strong>
                    )}
                  </span>
                  <span className={c.correoNombreEmpresa}>{marca.empresa}</span>
                </div>
                <div className={c.correoCuerpo}>
                  <p>Tu solicitud de traslado fue confirmada.</p>
                  <span className={c.correoEnlace}>Ver detalle del viaje</span>
                </div>
                <div className={c.correoPie}>Operado con FlotaÁgil</div>
              </div>
            </div>
            <figcaption>Correos automáticos (confirmaciones, avisos y recuperación).</figcaption>
          </figure>
        )}
      </div>
    </div>
  );
}
