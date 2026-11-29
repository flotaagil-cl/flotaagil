import { useEffect } from 'react';
import { Link } from 'react-router';
import { claseBoton } from '../../diseno/clases';
import e from '../../diseno/diseno.module.css';
import { PantallaAcceso, Separador } from '../../diseno/PantallaAcceso';
import { useContextoPortal } from '../contexto';
import portal from '../portal.module.css';
import { ReservaPublica } from './ReservaPublica';

/**
 * La dirección que la empresa comparte (/solicitar/:slug). Sin el módulo de cuentas (DC-51) es la reserva pública
 * (HU-51). Con el módulo ofrece ingresar o reservar sin cuenta (HU-60) con la presentación visual de PantallaAcceso.
 */
export function IrAlIngreso() {
  const { empresa, slug } = useContextoPortal();

  useEffect(() => {
    if (empresa.modulo_cuentas) document.title = `Pide tu traslado · ${empresa.razon_social}`;
  }, [empresa.modulo_cuentas, empresa.razon_social]);

  if (!empresa.modulo_cuentas) {
    return (
      <div className={portal.contenido}>
        <ReservaPublica />
      </div>
    );
  }

  return (
    <PantallaAcceso
      titulo="Pide tu traslado"
      subtitulo="Con tu cuenta ves tus viajes y pides más rápido. También puedes reservar sin cuenta y confirmar por correo."
      movil="centrado"
    >
      <div className={e.formulario}>
        <Link to={`/solicitar/${slug}/ingresar`} className={claseBoton('principal', true)}>
          Ingresar
        </Link>
        <Link to={`/solicitar/${slug}/reservar`} className={claseBoton('secundario', true)}>
          Reservar sin cuenta
        </Link>
        <Separador>¿Nuevo por aquí?</Separador>
        <div className={e.enlacesPie}>
          <p className={e.nota}>
            ¿Quieres guardar tus viajes?{' '}
            <Link to={`/solicitar/${slug}/cuenta`} className={e.enlace}>
              Crear cuenta personal
            </Link>
          </p>
          <p className={e.nota}>
            ¿Viajas por tu empresa?{' '}
            <Link to={`/solicitar/${slug}/registro-empresa`} className={e.enlace}>
              Registra tu convenio
            </Link>
          </p>
        </div>
      </div>
    </PantallaAcceso>
  );
}
