/**
 * CC-28 (HU-84, pulido): panel «Tarifas». Encabezado en una línea con la vigente y el borrador, guía de primeros
 * pasos, errores y avisos del borrador, y las siete pestañas, que se guardan solas en el borrador.
 */

import { useEffect, useState } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router';
import { Aviso } from '../componentes/Aviso';
import { Boton } from './BotonPanel';
import { AvisoDesplegable } from '../diseno/AvisoDesplegable';
import { Dialogo } from '../diseno/Dialogo';
import { EstadoGuardado } from '../diseno/EstadoGuardado';
import { MenuAcciones } from '../diseno/MenuAcciones';
import { Pestanas } from '../diseno/Pestanas';
import { Insignia } from '../diseno/Tarjeta';
import { useAceptarAviso, useDescartarBorrador, useLista, usePlantillaAeropuerto, useResumen, useRevision, type ResumenTarifas } from './api';
import { ContextoAutoguardado, useRegistroAutoguardado } from './autoguardado';
import { CobroConductor } from './CobroConductor';
import { mensajeDeError } from './errores';
import { Pasajero } from './Pasajero';
import { Peajes } from './Peajes';
import { PreciosFijos } from './PreciosFijos';
import { DialogoHistorial, DialogoPublicar } from './Publicar';
import { Recargos } from './Recargos';
import { Reglas } from './Reglas';
import { fechaCorta, fechaHora } from './textos';
import { Zonas } from './Zonas';
import t from './tarifas.module.css';

const PESTANAS = [
  { id: 'zonas', titulo: 'Zonas' },
  { id: 'rutas', titulo: 'Precios por ruta' },
  { id: 'reglas', titulo: 'Reglas' },
  { id: 'recargos', titulo: 'Recargos' },
  { id: 'peajes', titulo: 'Peajes' },
  { id: 'cobro', titulo: 'Cobro del conductor' },
  { id: 'pasajero', titulo: 'Pasajero' },
];

/** Las direcciones antiguas siguen sirviendo (?pestana=precios → rutas). */
const ANTIGUAS: Record<string, string> = { precios: 'rutas', 'precios-fijos': 'rutas' };

const CONTENIDO: Record<string, () => React.JSX.Element> = {
  zonas: Zonas,
  rutas: PreciosFijos,
  reglas: Reglas,
  recargos: Recargos,
  peajes: Peajes,
  cobro: CobroConductor,
  pasajero: Pasajero,
};

/** El «?» de cada pestaña: dos o tres líneas y un ejemplo. */
const AYUDA: Record<string, { texto: string; ejemplo: string }> = {
  zonas: {
    texto: 'Una zona nombra un lugar para usarlo en las rutas y las reglas: un grupo de comunas o un área dibujada en el mapa.',
    ejemplo: '«Oriente» = Providencia, Las Condes, Vitacura y Ñuñoa.',
  },
  rutas: {
    texto: 'Un precio por ruta cobra un monto cerrado entre dos lugares, sin contar km. Se usa antes que las reglas, salvo las que tienen prioridad.',
    ejemplo: 'Aeropuerto → Las Condes, $25.000, en los dos sentidos.',
  },
  reglas: {
    texto: 'Las reglas calculan el precio cuando no hay precio por ruta. Se revisan de arriba abajo y gana la primera que aplica; la general queda al final.',
    ejemplo: '«Nocturno», de 22:00 a 06:00: $1.500 + $900 por km.',
  },
  recargos: {
    texto: 'Montos que se suman al precio: automáticos (por horario, maletas o lugar) o los que agrega el despacho, el pasajero o el conductor.',
    ejemplo: '«Mascota», $2.000, lo agrega el conductor al terminar.',
  },
  peajes: {
    texto: 'Cómo se cobran los peajes: incluidos en el precio, estimados según los pórticos de cada tramo, un monto fijo o lo que pague el conductor.',
    ejemplo: 'Estimados: Aeropuerto ↔ Oriente pasa por 2 pórticos y suma $3.200 en horario normal.',
  },
  cobro: {
    texto: 'Cuándo queda confirmado el precio y qué puede hacer el conductor si cobra otro monto.',
    ejemplo: 'Con motivo: hasta $5.000 sin aprobación; más que eso lo aprueba el despacho.',
  },
  pasajero: {
    texto: 'Si el pasajero ve lo que se le cobrará al pedir, en el correo de confirmación y en su viaje. Apagado, nunca ve montos.',
    ejemplo: 'Encendido: «Total a pagar $25.000», con el desglose.',
  },
};

function lineaEstado(datos: ResumenTarifas | undefined): string {
  if (!datos) return '';
  const partes = [
    datos.vigente ? `Vigente v${datos.vigente.numero} desde ${fechaCorta(datos.vigente.vigente_desde)}` : 'Sin tarifa publicada',
  ];
  if (datos.borrador) partes.push(`Borrador con ${datos.borrador.cambios} ${datos.borrador.cambios === 1 ? 'cambio' : 'cambios'}`);
  return partes.join(' · ');
}

/** Sin tarifa publicada (o desde «Primeros pasos»): los cuatro pasos y la tarifa típica de aeropuerto. */
function PrimerosPasos({ datos, irA, onCerrar }: { datos: ResumenTarifas; irA: (pestana: string) => void; onCerrar?: () => void }) {
  const plantilla = usePlantillaAeropuerto();
  const zonas = useLista('zonas');
  const rutas = useLista('precios-fijos');
  const reglas = useLista('reglas');
  const general = reglas.data?.find((r) => r.es_general);
  const pasos = [
    { titulo: 'Crea tus zonas', texto: 'Por ejemplo «Aeropuerto» y «Oriente».', hecho: Boolean(zonas.data?.length), accion: () => irA('zonas'), boton: 'Ir a Zonas' },
    { titulo: 'Pon precio a tus rutas', texto: 'Aeropuerto → Oriente, $25.000.', hecho: Boolean(rutas.data?.length), accion: () => irA('rutas'), boton: 'Ir a Precios por ruta' },
    { titulo: 'Define la regla general', texto: 'Lo que se cobra cuando ninguna otra regla aplica.', hecho: Boolean(general?.parametros && Object.keys(general.parametros).length), enlace: general ? `reglas/${general.id}` : undefined, boton: 'Editar la regla general' },
    { titulo: 'Revisa y publica', texto: 'Desde ahí, cada reserva nueva se cotiza.', hecho: Boolean(datos.vigente), boton: 'Usa «Revisar y publicar» arriba' },
  ];
  return (
    <section className={t.guia} aria-labelledby="titulo-guia">
      <div className={t.guiaCabecera}>
        <h2 id="titulo-guia">Primeros pasos</h2>
        {onCerrar && (
          <Boton variante="texto" onClick={onCerrar}>
            Ocultar
          </Boton>
        )}
      </div>
      <ol className={t.pasosGuia}>
        {pasos.map((paso, i) => (
          <li key={paso.titulo} data-hecho={paso.hecho || undefined}>
            <span className={t.numeroPaso} aria-hidden="true">
              {paso.hecho ? '✓' : i + 1}
            </span>
            <div>
              <strong>
                {paso.titulo}
                {paso.hecho && <span className="solo-lector"> (hecho)</span>}
              </strong>
              <p>{paso.texto}</p>
              {paso.accion ? (
                <Boton variante="texto" onClick={paso.accion}>
                  {paso.boton}
                </Boton>
              ) : paso.enlace ? (
                <Link to={paso.enlace}>{paso.boton}</Link>
              ) : (
                <p className={t.ayuda}>{paso.boton}</p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {!datos.vigente && (
        <div className={t.plantilla}>
          <div>
            <strong>¿Quieres partir con algo hecho?</strong>
            <p className={t.ayuda}>Zonas, rutas, regla general y recargos de ejemplo para traslados al aeropuerto. Todo queda en el borrador y se puede cambiar.</p>
          </div>
          <Boton variante="secundario" cargando={plantilla.isPending} onClick={() => plantilla.mutate()}>
            Partir con una tarifa típica de aeropuerto
          </Boton>
          {plantilla.isError && <Aviso tipo="error">{mensajeDeError(plantilla.error)}</Aviso>}
        </div>
      )}
    </section>
  );
}

/** Avisos del borrador (amarillo, plegables, con «Es intencional») integrados en la línea de estado. */
function AvisosBorrador() {
  const revision = useRevision(true);
  const aceptar = useAceptarAviso();
  const avisos = (revision.data?.avisos ?? []).filter((a) => !a.aceptado);
  if (avisos.length === 0) return null;
  return (
    <AvisoDesplegable resumen={`${avisos.length} ${avisos.length === 1 ? 'aviso' : 'avisos'} · Ver`} compactoEnEscritorio>
      <ul>
        {avisos.map((a) => (
          <li key={a.clave}>
            <p>
              <span>{a.donde}:</span> {a.mensaje}
            </p>
            <Boton variante="texto" cargando={aceptar.isPending && aceptar.variables === a.clave} onClick={() => aceptar.mutate(a.clave)}>
              Es intencional
            </Boton>
          </li>
        ))}
      </ul>
      {aceptar.isError && <Aviso tipo="error">{mensajeDeError(aceptar.error)}</Aviso>}
    </AvisoDesplegable>
  );
}

/** Errores que impiden publicar y contador de avisos marcados como intencionales. */
function RevisionDelBorrador() {
  const revision = useRevision(true);
  const errores = revision.data?.errores ?? [];
  const intencionales = (revision.data?.avisos ?? []).filter((a) => a.aceptado).length;
  if (!revision.data || (errores.length === 0 && intencionales === 0)) return null;
  return (
    <div className={t.revisionBorrador}>
      {errores.length > 0 && (
        <div className={t.erroresBorrador} role="alert">
          <strong>
            {errores.length} {errores.length === 1 ? 'error impide' : 'errores impiden'} publicar
          </strong>
          <ul>
            {errores.map((e) => (
              <li key={e.clave}>
                <span>{e.donde}:</span> {e.mensaje}
              </li>
            ))}
          </ul>
        </div>
      )}
      {intencionales > 0 && (
        <p className={t.ayuda}>
          {intencionales} {intencionales === 1 ? 'aviso marcado como intencional' : 'avisos marcados como intencionales'} en esta versión.
        </p>
      )}
    </div>
  );
}

function CajaAyuda({ pestana }: { pestana: string }) {
  const ayuda = AYUDA[pestana];
  return (
    <div className={t.cajaAyuda} role="note">
      <p>{ayuda.texto}</p>
      <p>
        <strong>Ejemplo:</strong> {ayuda.ejemplo}
      </p>
    </div>
  );
}

export function Tarifas() {
  const resumen = useResumen();
  const descartar = useDescartarBorrador();
  const registro = useRegistroAutoguardado();
  const [parametros, setParametros] = useSearchParams();
  const [dialogo, setDialogo] = useState<'publicar' | 'historial' | 'descartar' | null>(null);
  const [verGuia, setVerGuia] = useState(false);
  const [ayudaAbierta, setAyudaAbierta] = useState(false);
  const pedida = parametros.get('pestana') ?? '';
  const activa = PESTANAS.some((p) => p.id === pedida) ? pedida : ANTIGUAS[pedida] ?? 'zonas';
  const tituloActiva = PESTANAS.find((p) => p.id === activa)?.titulo ?? '';
  const Contenido = CONTENIDO[activa];
  const datos = resumen.data;
  const irA = (pestana: string) => {
    setAyudaAbierta(false);
    setParametros({ pestana }, { replace: true });
  };

  // Una dirección antigua se reescribe a la nueva (sin sumar una entrada al historial).
  useEffect(() => {
    if (ANTIGUAS[pedida]) setParametros({ pestana: ANTIGUAS[pedida] }, { replace: true });
  }, [pedida, setParametros]);

  // En el celular las pestañas se desplazan: la activa queda centrada y lejos de los bordes difuminados.
  useEffect(() => {
    const pestana = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (typeof pestana?.scrollIntoView === 'function') pestana.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [activa]);

  // Al salir con cambios escritos que aún no se guardan, se pide confirmación (navegación interna y del navegador).
  const bloqueo = useBlocker(({ currentLocation, nextLocation }) => registro.hayPendientes && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!registro.hayPendientes) return;
    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault();
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [registro.hayPendientes]);

  const opcionesMas = [
    { texto: 'Historial de versiones', onSeleccionar: () => setDialogo('historial') },
    { texto: 'Primeros pasos', onSeleccionar: () => setVerGuia(true) },
    ...(datos?.borrador ? [{ texto: 'Descartar borrador…', onSeleccionar: () => setDialogo('descartar'), peligro: true }] : []),
  ];

  return (
    <ContextoAutoguardado.Provider value={registro}>
      <section>
        <div className={t.encabezado}>
          <div className={t.tituloBloque}>
            <h1>Tarifas</h1>
            <div className={t.filaEstado}>
              <p className={t.lineaEstado}>
                {lineaEstado(datos)}
                {datos?.programada && (
                  <Insignia tono="info">
                    v{datos.programada.numero} programada para el {fechaHora(datos.programada.vigente_desde)}
                  </Insignia>
                )}
              </p>
              {datos?.borrador && <AvisosBorrador />}
            </div>
            <EstadoGuardado guardado={registro.guardado} />
          </div>
          <div className={t.accionesEncabezado}>
            <Boton onClick={() => setDialogo('publicar')} disabled={!datos?.borrador || !datos.puede_publicar}>
              Revisar y publicar
            </Boton>
            <MenuAcciones etiqueta="Más opciones de la tarifa" texto="Más" opciones={opcionesMas} />
          </div>
        </div>
        {datos?.borrador && !datos.puede_publicar && <Aviso>Puedes editar el borrador; publicarlo lo hace el administrador.</Aviso>}
        {resumen.isError && <Aviso tipo="error">{mensajeDeError(resumen.error)}</Aviso>}
        {datos && (!datos.vigente || verGuia) && <PrimerosPasos datos={datos} irA={irA} onCerrar={datos.vigente ? () => setVerGuia(false) : undefined} />}
        {datos?.borrador && <RevisionDelBorrador />}

        <div className={t.conPestanas}>
          <Pestanas
            etiqueta="Secciones de la tarifa"
            pestanas={PESTANAS}
            activa={activa}
            onCambiar={irA}
            derecha={
              <button
                type="button"
                className={t.botonAyuda}
                aria-expanded={ayudaAbierta}
                aria-label={`Ayuda de ${tituloActiva}`}
                onClick={() => setAyudaAbierta((v) => !v)}
              >
                ?
              </button>
            }
          >
            {ayudaAbierta && <CajaAyuda key={activa} pestana={activa} />}
            <Contenido />
          </Pestanas>
        </div>

        <DialogoPublicar abierto={dialogo === 'publicar'} onCerrar={() => setDialogo(null)} />
        <DialogoHistorial abierto={dialogo === 'historial'} onCerrar={() => setDialogo(null)} resumen={datos} />
        <Dialogo abierto={dialogo === 'descartar'} titulo="Descartar el borrador" onCerrar={() => setDialogo(null)}>
          <div className={t.cuerpoDialogo}>
            <p>Se pierden los {datos?.borrador?.cambios ?? 0} cambios sin publicar. La tarifa vigente no cambia.</p>
            {descartar.isError && <Aviso tipo="error">{mensajeDeError(descartar.error)}</Aviso>}
          </div>
          <div className={t.pieDialogo}>
            <Boton variante="secundario" onClick={() => setDialogo(null)}>
              Cancelar
            </Boton>
            <Boton variante="peligro" cargando={descartar.isPending} onClick={() => descartar.mutate(undefined, { onSuccess: () => setDialogo(null) })}>
              Descartar
            </Boton>
          </div>
        </Dialogo>
        <Dialogo abierto={bloqueo.state === 'blocked'} titulo="Hay cambios sin guardar" onCerrar={() => bloqueo.reset?.()}>
          <div className={t.cuerpoDialogo}>
            <p>Un campo tiene cambios que aún no se guardan en el borrador. Si sales ahora, se pierden.</p>
          </div>
          <div className={t.pieDialogo}>
            <Boton variante="secundario" onClick={() => bloqueo.reset?.()}>
              Seguir editando
            </Boton>
            <Boton variante="peligro" onClick={() => bloqueo.proceed?.()}>
              Salir sin guardar
            </Boton>
          </div>
        </Dialogo>
      </section>
    </ContextoAutoguardado.Provider>
  );
}
