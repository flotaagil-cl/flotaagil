/** Pulido de Tarifas: borrar cualquier cosa pide confirmación y dice dónde se usa. */

import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Dialogo } from '../diseno/Dialogo';
import { mensajeDeError } from './errores';
import t from './tarifas.module.css';

interface Props {
  /** Lo que se quita («el pórtico Lo Prado»); null cierra el diálogo. */
  que: string | null;
  /** Dónde se usa, en una frase («Lo cruzan 2 tramos: …»). */
  usos: string;
  cargando?: boolean;
  error?: unknown;
  onConfirmar: () => void;
  onCerrar: () => void;
}

export function DialogoQuitar({ que, usos, cargando, error, onConfirmar, onCerrar }: Props) {
  return (
    <Dialogo abierto={que !== null} titulo="Quitar del borrador" onCerrar={onCerrar}>
      <div className={t.cuerpoDialogo}>
        <p>¿Quitar {que} del borrador?</p>
        <p>{usos}</p>
        {error ? <Aviso tipo="error">{mensajeDeError(error)}</Aviso> : null}
      </div>
      <div className={t.pieDialogo}>
        <Boton variante="secundario" onClick={onCerrar}>
          Cancelar
        </Boton>
        <Boton variante="peligro" cargando={cargando} onClick={onConfirmar}>
          Quitar
        </Boton>
      </div>
    </Dialogo>
  );
}
