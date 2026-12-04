/** Pulido de Tarifas: pestaña «Pasajero» (DC-103). El interruptor y una vista previa de lo que ve el pasajero. */

import { Aviso } from '../componentes/Aviso';
import { Interruptor } from '../diseno/Interruptor';
import { PrecioDelPasajero, type PrecioPasajero } from '../diseno/PrecioPasajero';
import { useGuardarPoliticaCobro, usePoliticaCobro } from './api';
import { useAutoguardado } from './autoguardado';
import { mensajeDeError } from './errores';
import t from './tarifas.module.css';

/** Datos sintéticos de ejemplo: una ruta del aeropuerto con su recargo. */
const EJEMPLO: PrecioPasajero = {
  tipo: 'TOTAL',
  total: 25000,
  tarifa: null,
  nombre: 'Aeropuerto → Las Condes',
  lineas: [
    { concepto: 'Aeropuerto → Las Condes', monto: 22000 },
    { concepto: 'Retiro en aeropuerto', monto: 3000 },
  ],
  nota: '',
};

export function Pasajero() {
  const politica = usePoliticaCobro();
  const guardarPolitica = useGuardarPoliticaCobro();
  const { guardar } = useAutoguardado();
  if (politica.isPending) return <p>Cargando…</p>;
  if (politica.isError) return <Aviso tipo="error">{mensajeDeError(politica.error, 'lo que ve el pasajero')}</Aviso>;
  const activo = politica.data.mostrar_precio_pasajero ?? false;

  return (
    <div className={t.dosColumnas}>
      <section className={t.seccion} aria-labelledby="titulo-pasajero">
        <h2 id="titulo-pasajero" className={t.tituloSeccion}>
          Lo que ve el pasajero
        </h2>
        <Interruptor
          etiqueta="Mostrar al pasajero lo que se le cobrará"
          etiquetaVisible
          activo={activo}
          onCambiar={(valor) => void guardar(() => guardarPolitica.mutateAsync({ mostrar_precio_pasajero: valor }))}
        />
        <p className={t.ayuda}>
          Vale para todos los viajes y canales: el formulario público, el portal con cuenta y los convenios. Se ve al pedir, en el correo de
          confirmación y en el detalle de su viaje. Si el monto aún puede cambiar, dice «Precio por confirmar» o «Precio estimado». Rige al
          publicar la tarifa.
        </p>
      </section>
      <section className={t.seccion} aria-labelledby="titulo-vista-previa">
        <h2 id="titulo-vista-previa" className={t.tituloSeccion}>
          Vista previa
        </h2>
        {activo ? (
          <div className={t.vistaPrevia}>
            <PrecioDelPasajero precio={EJEMPLO} />
          </div>
        ) : (
          <p className={t.vistaPreviaVacia}>Con el interruptor apagado, el pasajero no ve montos: ni al pedir, ni en el correo, ni en su viaje.</p>
        )}
        <p className={t.ayuda}>Ejemplo con datos de muestra: un viaje del aeropuerto a Las Condes con el recargo de retiro.</p>
      </section>
    </div>
  );
}
