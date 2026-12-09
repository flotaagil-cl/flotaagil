import { useNavigate } from 'react-router';
import { useTitulo } from '../../diseno/titulo';
import { useContextoPortal } from '../contexto';
import { TextoPrivacidad } from '../Privacidad';
import estilos from '../portal.module.css';

export function Privacidad() {
  const { empresa, slug } = useContextoPortal();
  const navigate = useNavigate();
  useTitulo('Aviso de privacidad', empresa.razon_social);

  function volver() {
    const idx = (window.history.state as { idx?: number } | null)?.idx;
    const hayHistorial = typeof idx === 'number' ? idx > 0 : window.history.length > 1;
    if (hayHistorial) {
      void navigate(-1);
    } else {
      void navigate(`/solicitar/${slug}`);
    }
  }

  return (
    <section className={estilos.tarjeta}>
      <h1>Aviso de privacidad</h1>
      <TextoPrivacidad razonSocial={empresa.razon_social} />
      <button type="button" className={estilos.botonSecundario} onClick={volver}>
        Volver
      </button>
    </section>
  );
}
