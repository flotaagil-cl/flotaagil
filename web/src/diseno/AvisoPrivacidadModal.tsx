import { useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { Boton } from './Boton';
import { Dialogo } from './Dialogo';
import e from './diseno.module.css';

/**
 * Aviso de privacidad del portal. **Texto provisional, pendiente de aprobación (PR-04)**: es un borrador para
 * que el formulario funcione; no hay un texto aprobado. Es la única fuente: lo usan el modal sobre formularios
 * y la página /solicitar/:slug/privacidad.
 */

export function FranjaProvisional() {
  return (
    <p className={e.franjaPrivacidad} role="note">
      Texto provisional, pendiente de aprobación.
    </p>
  );
}

export function TextoPrivacidad({ razonSocial }: { razonSocial: string }) {
  return (
    <div className={e.textoPrivacidad}>
      <FranjaProvisional />
      <p>
        <strong>{razonSocial}</strong> trata los datos que ingresas en este formulario para gestionar tu viaje.
      </p>
      <h3>Qué datos usamos</h3>
      <p>
        Tu nombre, correo electrónico, teléfono de contacto, las direcciones de origen y destino, la fecha y hora de
        recogida y, si corresponde, tu vuelo.
      </p>
      <h3>Para qué</h3>
      <p>
        Para confirmar tu solicitud, asignarte un conductor y enviarte por correo (o notificaciones en el navegador, si
        las activas) los avisos del estado de tu viaje. No usamos tus datos para publicidad.
      </p>
      <h3>Con quién los compartimos</h3>
      <p>
        Con el conductor asignado (nombre, teléfono y direcciones) y con el proveedor de correo que envía los avisos de
        tu viaje, solo para enviarlos.
      </p>
      <h3>Cuánto tiempo</h3>
      <p>Los datos del viaje se guardan 24 meses y el registro de avisos, 12 meses. Después se eliminan.</p>
      <h3>Tus derechos</h3>
      <p>
        Puedes pedir acceso, rectificación o eliminación de tus datos a {razonSocial}, según la normativa chilena de
        protección de datos personales.
      </p>
    </div>
  );
}

interface PropsModal {
  abierto: boolean;
  razonSocial: string;
  onCerrar: () => void;
}

export function AvisoPrivacidadModal({ abierto, razonSocial, onCerrar }: PropsModal) {
  if (!abierto) return null;
  const destino = document.querySelector('.tema-portal, .tema-flotaagil') ?? document.body;
  return createPortal(
    <Dialogo abierto={abierto} titulo="Aviso de privacidad" ancho="amplio" onCerrar={onCerrar}>
      <TextoPrivacidad razonSocial={razonSocial} />
      <div className={e.piePrivacidadModal}>
        <Boton variante="secundario" onClick={onCerrar}>
          Volver
        </Boton>
      </div>
    </Dialogo>,
    destino,
  );
}

interface PropsEnlace {
  slug: string;
  razonSocial: string;
  className?: string;
  children: ReactNode;
}

/**
 * Enlace al aviso de privacidad que despliega el modal sobre el formulario activo (sin perder datos),
 * conservando href hacia /solicitar/:slug/privacidad para apertura en pestaña nueva con Ctrl/Cmd+clic.
 */
export function EnlacePrivacidad({ slug, razonSocial, className, children }: PropsEnlace) {
  const [abierto, setAbierto] = useState(false);

  function abrir(evento: MouseEvent<HTMLAnchorElement>) {
    if (
      evento.defaultPrevented ||
      evento.button !== 0 ||
      evento.metaKey ||
      evento.ctrlKey ||
      evento.shiftKey ||
      evento.altKey
    ) {
      return;
    }
    evento.preventDefault();
    evento.stopPropagation();
    setAbierto(true);
  }

  return (
    <>
      <Link to={`/solicitar/${slug}/privacidad`} className={className} onClick={abrir}>
        {children}
      </Link>
      <AvisoPrivacidadModal abierto={abierto} razonSocial={razonSocial} onCerrar={() => setAbierto(false)} />
    </>
  );
}
