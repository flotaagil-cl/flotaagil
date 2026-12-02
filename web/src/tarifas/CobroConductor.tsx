/**
 * CC-28 (HU-84, pulido): pestaña «Cobro del conductor». Cuándo queda confirmado el precio, qué puede hacer el
 * conductor y permisos. Se guarda sola en el borrador: al elegir una opción o al salir de un campo.
 */

import { useState } from 'react';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { CampoMonto } from '../diseno/CampoMonto';
import { Icono } from '../diseno/Icono';
import { Interruptor } from '../diseno/Interruptor';
import { Segmentado } from '../diseno/Segmentado';
import { Campo } from '../formularios/Campo';
import { useSesion } from '../sesion/SesionProvider';
import { useGuardarPoliticaCobro, usePoliticaCobro, type PoliticaCobro } from './api';
import { useAutoguardado } from './autoguardado';
import { mensajeDeError } from './errores';
import { pesos } from './textos';
import t from './tarifas.module.css';

type Ajuste = NonNullable<PoliticaCobro['ajuste_conductor']>;

const AJUSTES: { valor: Ajuste; titulo: string; texto: string }[] = [
  { valor: 'NINGUNO', titulo: 'No puede cambiar el monto', texto: 'Cobra exactamente lo calculado. En la app no hay botón para cambiarlo.' },
  { valor: 'CON_MOTIVO', titulo: 'Lo ajusta con motivo', texto: 'Elige un motivo; sobre el tope, lo aprueba el despacho.' },
  { valor: 'LIBRE', titulo: 'Lo escribe libre', texto: 'Escribe el monto; la diferencia queda registrada para el cierre de caja.' },
];

const REDONDEOS = [
  { valor: '0', texto: 'Sin' },
  { valor: '100', texto: '$100' },
  { valor: '500', texto: '$500' },
  { valor: '1000', texto: '$1.000' },
];

function Formulario({ politica, administrador }: { politica: PoliticaCobro; administrador: boolean }) {
  const guardarPolitica = useGuardarPoliticaCobro();
  const { guardar, pendiente } = useAutoguardado();
  const [tope, setTope] = useState<number | null>(politica.tope_ajuste ?? 5000);
  const [espera, setEspera] = useState(String(politica.espera_aprobacion_min ?? 5));
  const [nuevoMotivo, setNuevoMotivo] = useState('');
  const [error, setError] = useState<{ campo: string; texto: string } | null>(null);
  const ajuste = politica.ajuste_conductor ?? 'CON_MOTIVO';
  const motivos = politica.motivos_ajuste ?? [];
  const redondeo = String(politica.redondeo ?? 0);

  const enviar = (cambio: Partial<PoliticaCobro>) => void guardar(() => guardarPolitica.mutateAsync(cambio));

  function guardarTope() {
    if (tope === null) return setError({ campo: 'tope', texto: 'Indica un monto.' });
    setError(null);
    if (tope !== politica.tope_ajuste) enviar({ tope_ajuste: tope });
    else pendiente(false);
  }

  function guardarEspera() {
    const minutos = Number(espera);
    if (!/^\d+$/.test(espera) || minutos < 1 || minutos > 120) return setError({ campo: 'espera', texto: 'Entre 1 y 120 minutos.' });
    setError(null);
    if (minutos !== politica.espera_aprobacion_min) enviar({ espera_aprobacion_min: minutos });
    else pendiente(false);
  }

  function agregarMotivo() {
    const motivo = nuevoMotivo.trim();
    setNuevoMotivo('');
    pendiente(false);
    if (motivo && !motivos.includes(motivo)) enviar({ motivos_ajuste: [...motivos, motivo] });
  }

  return (
    <div className={t.columna}>
      <fieldset className={t.seccion}>
        <legend>Cuándo queda confirmado el precio</legend>
        <p className={t.ayuda}>Solo importa en las reglas que cobran por km o por minuto. Los precios por ruta no usan km.</p>
        <fieldset className={t.modosAnchos}>
          <legend className="solo-lector">Fuente de los km y minutos</legend>
          <label className={t.modo}>
            <input type="radio" name="fuente-km" checked={politica.fuente_km !== 'GPS'} onChange={() => enviar({ fuente_km: 'DESPACHADOR' })} />
            <div>
              <strong>Al confirmar, con los km del despacho</strong>
              <span>El despachador ingresa km y minutos en la reserva. Sin ellos, el precio queda por calcular.</span>
            </div>
          </label>
          <label className={t.modo}>
            <input type="radio" name="fuente-km" checked={politica.fuente_km === 'GPS'} onChange={() => enviar({ fuente_km: 'GPS' })} />
            <div>
              <strong>Al terminar, con el recorrido real</strong>
              <span>Km del GPS y minutos con el pasajero a bordo. Si el GPS no alcanza, usa los km del despacho.</span>
            </div>
          </label>
        </fieldset>
        <Segmentado
          etiqueta="Redondear el total hacia arriba a"
          forma="pastillas"
          opciones={REDONDEOS}
          valor={redondeo}
          onCambiar={(valor) => enviar({ redondeo: Number(valor) })}
        />
      </fieldset>

      <fieldset className={t.seccion}>
        <legend>Qué puede hacer el conductor al cobrar</legend>
        <fieldset className={t.modosAnchos}>
          <legend className="solo-lector">Ajuste del monto</legend>
          {AJUSTES.map((a) => (
            <label key={a.valor} className={t.modo}>
              <input type="radio" name="ajuste" checked={ajuste === a.valor} onChange={() => enviar({ ajuste_conductor: a.valor })} />
              <div>
                <strong>{a.titulo}</strong>
                <span>{a.texto}</span>
              </div>
            </label>
          ))}
        </fieldset>
        {ajuste === 'CON_MOTIVO' && (
          <>
            <CampoMonto
              etiqueta="Ajuste sin aprobación hasta"
              valor={tope}
              onCambiar={(valor) => {
                setTope(valor);
                pendiente(true);
              }}
              onBlur={guardarTope}
              error={error?.campo === 'tope' ? error.texto : undefined}
              ayuda={`Hasta ${pesos(tope ?? 0)} hacia arriba o hacia abajo, sin pasar por el despacho.`}
            />
            <p className={t.frase}>
              <label htmlFor="espera-aprobacion">Si el despacho no responde en</label>{' '}
              <input
                id="espera-aprobacion"
                className={t.minutosEnFrase}
                inputMode="numeric"
                value={espera}
                aria-describedby="espera-explica"
                aria-invalid={error?.campo === 'espera' || undefined}
                onChange={(e) => {
                  setEspera(e.target.value);
                  pendiente(true);
                }}
                onBlur={guardarEspera}
              />{' '}
              <span id="espera-explica">min, el conductor termina igual y el ajuste queda pendiente para la caja.</span>
            </p>
            {error?.campo === 'espera' && <p className={t.errorCampo}>{error.texto}</p>}
            <fieldset className={t.seccion}>
              <legend>Motivos que puede elegir</legend>
              <ul className={t.chips} aria-label="Motivos de ajuste">
                {motivos.map((m) => (
                  <li key={m} className={t.chip}>
                    {m}
                    <button
                      type="button"
                      className={t.botonIcono}
                      aria-label={`Quitar el motivo ${m}`}
                      onClick={() => enviar({ motivos_ajuste: motivos.filter((x) => x !== m) })}
                      disabled={motivos.length === 1}
                      title={motivos.length === 1 ? 'Debe quedar al menos un motivo' : undefined}
                    >
                      <Icono nombre="cerrar" tamano={16} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className={t.barra}>
                <Campo etiqueta="Nuevo motivo">
                  {(control) => (
                    <input
                      {...control}
                      maxLength={60}
                      value={nuevoMotivo}
                      onChange={(e) => {
                        setNuevoMotivo(e.target.value);
                        pendiente(Boolean(e.target.value.trim()));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          agregarMotivo();
                        }
                      }}
                    />
                  )}
                </Campo>
                <Boton variante="secundario" onClick={agregarMotivo} disabled={!nuevoMotivo.trim()}>
                  <Icono nombre="mas" /> Agregar motivo
                </Boton>
              </div>
            </fieldset>
          </>
        )}
      </fieldset>

      <fieldset className={t.seccion}>
        <legend>Permisos</legend>
        <p className={t.ayuda}>El acceso a Tarifas se activa por despachador en Usuarios (módulo «Tarifas»). El administrador siempre puede editar y publicar.</p>
        <Interruptor
          etiqueta="Los despachadores con el módulo también pueden publicar"
          etiquetaVisible
          textos={['Sí', 'No']}
          activo={politica.despachador_puede_publicar ?? false}
          disabled={!administrador}
          onCambiar={(valor) => enviar({ despachador_puede_publicar: valor })}
        />
        {!administrador && <p className={t.ayuda}>Solo el administrador cambia este permiso.</p>}
      </fieldset>
      {guardarPolitica.isError && <Aviso tipo="error">{mensajeDeError(guardarPolitica.error)}</Aviso>}
    </div>
  );
}

export function CobroConductor() {
  const politica = usePoliticaCobro();
  const { estado } = useSesion();
  const administrador = estado.fase === 'autenticada' && estado.usuario.rol === 'ADMINISTRADOR';
  if (politica.isPending) return <p>Cargando el cobro del conductor…</p>;
  if (politica.isError) return <Aviso tipo="error">{mensajeDeError(politica.error, 'el cobro del conductor')}</Aviso>;
  return <Formulario politica={politica.data} administrador={administrador} />;
}
