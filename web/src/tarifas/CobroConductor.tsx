/** CC-28 (HU-84): pestaña «Cobro del conductor». Cuándo queda fijo el precio, qué puede hacer el conductor y permisos. */

import { useState, type FormEvent } from 'react';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Casilla } from '../diseno/Campo';
import { Icono } from '../diseno/Icono';
import { Campo } from '../formularios/Campo';
import { useSesion } from '../sesion/SesionProvider';
import { useGuardarPoliticaCobro, usePoliticaCobro, type PoliticaCobro } from './api';
import { erroresDeCampos, mensajeDeError } from './errores';
import { leerMonto, pesos } from './textos';
import t from './tarifas.module.css';

const AJUSTES: { valor: NonNullable<PoliticaCobro['ajuste_conductor']>; titulo: string; texto: string }[] = [
  { valor: 'NINGUNO', titulo: 'No puede cambiar el monto', texto: 'Cobra exactamente lo calculado.' },
  { valor: 'CON_MOTIVO', titulo: 'Lo ajusta con motivo', texto: 'Elige un motivo de la lista; sobre el tope, lo aprueba el despacho.' },
  { valor: 'LIBRE', titulo: 'Lo escribe libre', texto: 'La diferencia queda registrada para el cierre de caja.' },
];

const CAMPOS = ['fuente_km', 'ajuste_conductor', 'tope_ajuste', 'espera_aprobacion_min', 'redondeo', 'motivos_ajuste', 'despachador_puede_publicar'];

function Formulario({ politica, administrador }: { politica: PoliticaCobro; administrador: boolean }) {
  const guardar = useGuardarPoliticaCobro();
  const [fuente, setFuente] = useState(politica.fuente_km ?? 'DESPACHADOR');
  const [ajuste, setAjuste] = useState(politica.ajuste_conductor ?? 'CON_MOTIVO');
  const [tope, setTope] = useState(String(politica.tope_ajuste ?? 5000));
  const [espera, setEspera] = useState(String(politica.espera_aprobacion_min ?? 5));
  const [redondeo, setRedondeo] = useState(String(politica.redondeo ?? 0));
  const [motivos, setMotivos] = useState<string[]>(politica.motivos_ajuste ?? []);
  const [nuevoMotivo, setNuevoMotivo] = useState('');
  const [despachoPublica, setDespachoPublica] = useState(politica.despachador_puede_publicar ?? false);
  const [mostrarPrecio, setMostrarPrecio] = useState(politica.mostrar_precio_pasajero ?? false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [generales, setGenerales] = useState<string[]>([]);
  const [listo, setListo] = useState(false);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    setListo(false);
    const locales: Record<string, string> = {};
    if (leerMonto(tope) === null) locales.tope_ajuste = 'Indica un monto entero.';
    if (!/^\d+$/.test(espera)) locales.espera_aprobacion_min = 'Indica los minutos.';
    if (ajuste === 'CON_MOTIVO' && !motivos.length) locales.motivos_ajuste = 'Agrega al menos un motivo.';
    setErrores(locales);
    setGenerales([]);
    if (Object.keys(locales).length) return;
    guardar.mutate(
      {
        fuente_km: fuente,
        ajuste_conductor: ajuste,
        tope_ajuste: leerMonto(tope)!,
        espera_aprobacion_min: Number(espera),
        redondeo: Number(redondeo),
        motivos_ajuste: motivos,
        mostrar_precio_pasajero: mostrarPrecio,
        ...(administrador ? { despachador_puede_publicar: despachoPublica } : {}),
      },
      {
        onSuccess: () => setListo(true),
        onError: (e) => {
          const r = erroresDeCampos(e, CAMPOS);
          setErrores(r.campos);
          setGenerales(r.generales);
        },
      },
    );
  }

  return (
    <form onSubmit={enviar} className={t.columna} noValidate>
      <fieldset className={t.seccion}>
        <legend>Cuándo queda fijo el precio</legend>
        <p className={t.ayuda}>Solo importa para las reglas que cobran por km o por minuto. Los precios fijos no usan km.</p>
        <fieldset className={t.modos}>
          <legend className="solo-lector">Fuente de los km y minutos</legend>
          <label className={t.modo}>
            <input type="radio" name="fuente-km" checked={fuente === 'DESPACHADOR'} onChange={() => setFuente('DESPACHADOR')} />
            <div>
              <strong>Al confirmar, con los km del despacho</strong>
              <span>El despachador ingresa km y minutos de la ruta en la reserva. Sin ellos, el precio queda por calcular.</span>
            </div>
          </label>
          <label className={t.modo}>
            <input type="radio" name="fuente-km" checked={fuente === 'GPS'} onChange={() => setFuente('GPS')} />
            <div>
              <strong>Al finalizar, con el recorrido real</strong>
              <span>Km del GPS y minutos con el pasajero a bordo. Si el GPS no alcanza, usa los km del despacho.</span>
            </div>
          </label>
        </fieldset>
        <Campo etiqueta="Redondear el total hacia arriba a" error={errores.redondeo}>
          {(control) => (
            <select {...control} value={redondeo} onChange={(e) => setRedondeo(e.target.value)}>
              <option value="0">Sin redondeo</option>
              <option value="10">$10</option>
              <option value="100">$100</option>
              <option value="500">$500</option>
              <option value="1000">$1.000</option>
            </select>
          )}
        </Campo>
      </fieldset>

      <fieldset className={t.seccion}>
        <legend>Qué puede hacer el conductor al cobrar</legend>
        <fieldset className={t.modos}>
          <legend className="solo-lector">Ajuste del monto</legend>
          {AJUSTES.map((a) => (
            <label key={a.valor} className={t.modo}>
              <input type="radio" name="ajuste" checked={ajuste === a.valor} onChange={() => setAjuste(a.valor)} />
              <div>
                <strong>{a.titulo}</strong>
                <span>{a.texto}</span>
              </div>
            </label>
          ))}
        </fieldset>
        {ajuste === 'CON_MOTIVO' && (
          <>
            <div className={t.grilla}>
              <Campo etiqueta="Ajuste sin aprobación hasta" error={errores.tope_ajuste} ayuda={`Hoy: ${pesos(leerMonto(tope))} hacia arriba o hacia abajo.`}>
                {(control) => <input {...control} inputMode="numeric" value={tope} onChange={(e) => setTope(e.target.value)} />}
              </Campo>
              <Campo etiqueta="Minutos de espera por la aprobación" error={errores.espera_aprobacion_min} ayuda="Después, el conductor finaliza y el ajuste queda pendiente para la caja.">
                {(control) => <input {...control} type="number" min={1} max={120} value={espera} onChange={(e) => setEspera(e.target.value)} />}
              </Campo>
            </div>
            <fieldset className={t.seccion}>
              <legend>Motivos que puede elegir</legend>
              <ul className={t.chips} aria-label="Motivos de ajuste">
                {motivos.map((m) => (
                  <li key={m} className={t.chip}>
                    {m}
                    <button type="button" className={t.botonIcono} aria-label={`Quitar el motivo ${m}`} onClick={() => setMotivos(motivos.filter((x) => x !== m))}>
                      <Icono nombre="cerrar" tamano={16} />
                    </button>
                  </li>
                ))}
              </ul>
              <div className={t.barra}>
                <Campo etiqueta="Nuevo motivo" error={errores.motivos_ajuste}>
                  {(control) => <input {...control} maxLength={60} value={nuevoMotivo} onChange={(e) => setNuevoMotivo(e.target.value)} />}
                </Campo>
                <Boton
                  variante="secundario"
                  onClick={() => {
                    const motivo = nuevoMotivo.trim();
                    if (motivo && !motivos.includes(motivo)) setMotivos([...motivos, motivo]);
                    setNuevoMotivo('');
                  }}
                >
                  <Icono nombre="mas" /> Agregar motivo
                </Boton>
              </div>
            </fieldset>
          </>
        )}
      </fieldset>

      <fieldset className={t.seccion}>
        <legend>Lo que ve el pasajero</legend>
        <Casilla checked={mostrarPrecio} onChange={(e) => setMostrarPrecio(e.target.checked)}>
          Mostrar al pasajero lo que se le cobrará
        </Casilla>
        <p className={t.ayuda}>
          Vale para todos los viajes y canales (formulario público, portal con cuenta y convenios): el total al pedir, en el correo de
          confirmación y en el detalle de su viaje, con el desglose visible. Si el monto aún puede cambiar, se muestra como «Precio por
          confirmar» o «Precio estimado». Rige al publicar la tarifa.
        </p>
      </fieldset>

      <fieldset className={t.seccion}>
        <legend>Permisos</legend>
        <p className={t.ayuda}>
          El acceso a Tarifas se activa por despachador en Usuarios (módulo «Tarifas»). El administrador siempre puede editar y publicar.
        </p>
        <Casilla checked={despachoPublica} disabled={!administrador} onChange={(e) => setDespachoPublica(e.target.checked)}>
          Los despachadores con el módulo también pueden publicar
        </Casilla>
        {!administrador && <p className={t.ayuda}>Solo el administrador cambia este permiso.</p>}
      </fieldset>

      {generales.length > 0 && <Aviso tipo="error">{generales.join(' ')}</Aviso>}
      {listo && <Aviso>Cobro del conductor guardado en el borrador.</Aviso>}
      <div>
        <Boton type="submit" cargando={guardar.isPending}>
          Guardar
        </Boton>
      </div>
    </form>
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
