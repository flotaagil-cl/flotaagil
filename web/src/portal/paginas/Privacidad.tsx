import { Link } from 'react-router';
import { useTitulo } from '../../diseno/titulo';
import { useContextoPortal } from '../contexto';
import { TextoPrivacidad } from '../Privacidad';
import estilos from '../portal.module.css';

export function Privacidad() {
  const { empresa, slug } = useContextoPortal();
  useTitulo('Aviso de privacidad', empresa.razon_social);
  return (
    <section className={estilos.tarjeta}>
      <h1>Aviso de privacidad</h1>
      <TextoPrivacidad razonSocial={empresa.razon_social} />
      {/* Con cuentas activas vuelve al ingreso; sin el módulo vuelve al portal de reservas. */}
      <Link to={empresa.modulo_cuentas ? `/solicitar/${slug}/ingresar` : `/solicitar/${slug}`} className={estilos.botonSecundario}>
        {empresa.modulo_cuentas ? 'Volver al ingreso' : 'Volver al portal'}
      </Link>
    </section>
  );
}
