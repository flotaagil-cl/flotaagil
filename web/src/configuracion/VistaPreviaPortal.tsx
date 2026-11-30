/**
 * Columna lateral informativa de Configuración: contexto de empresa/portal y vista previa en vivo
 * de botones de emergencia y ventana de confirmación (sin mutar estado en el servidor).
 */

import { useEffect, useRef, useState } from 'react';
import type { components } from '../api/esquema';
import { conWhatsapp } from '../componentes/central';
import estilos from '../componentes/panel.module.css';
import { DatoFijo } from '../diseno/Campo';
import { Icono } from '../diseno/Icono';
import c from './configuracion.module.css';

type EmpresaResumen = components['schemas']['EmpresaResumen'];

interface PropsVistaPreviaPortal {
  empresa?: EmpresaResumen;
  telefono: string;
  whatsapp: string;
  horasConfirmacion: number | null;
  plazoCorto: number | null;
  horasCierre: number | null;
}

export function VistaPreviaPortal({
  empresa,
  telefono,
  whatsapp,
  horasConfirmacion,
  plazoCorto,
  horasCierre,
}: PropsVistaPreviaPortal) {
  const [copiado, setCopiado] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const slug = empresa?.slug ?? '';
  const rutaPortal = slug ? `/solicitar/${slug}` : null;
  const moduloActivo = Boolean(empresa?.modulo_cuentas);
  const telLimpio = telefono.trim();
  const waLimpio = whatsapp.trim();
  const efectivos = conWhatsapp({ telefono: telLimpio || null, whatsapp: waLimpio || null });
  const usaFallbackWhatsapp = Boolean(!waLimpio && telLimpio);
  const plazoInconsistente = horasConfirmacion !== null && plazoCorto !== null && plazoCorto >= horasConfirmacion * 60;

  async function copiarEnlace() {
    if (!rutaPortal) return;
    const urlCompleta = `${window.location.origin}${rutaPortal}`;
    try {
      await navigator.clipboard?.writeText(urlCompleta);
      setCopiado(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Entornos sin portapapeles activo.
    }
  }

  return (
    <aside className={c.columnaLateral} aria-label="Resumen del portal y vista previa">
      <section className={c.tarjeta} aria-labelledby="titulo-empresa-portal">
        <div className={c.cabeceraTarjeta}>
          <div className={c.tituloTarjetaBloque}>
            <span className={c.iconoSeccion} aria-hidden="true">
              <Icono nombre="convenios" tamano={18} />
            </span>
            <div>
              <h2 id="titulo-empresa-portal">Empresa y portal</h2>
              <p className={c.descripcionTarjeta}>{empresa?.razon_social ?? 'Portal público de reservas'}</p>
            </div>
          </div>
        </div>

        <DatoFijo
          etiqueta="Módulo de cuentas"
          valor={moduloActivo ? 'Activo (cuentas propias)' : 'Inactivo (portal base)'}
          icono="usuarios"
        />

        {rutaPortal && (
          <div className={c.enlacePortalBloque}>
            <span className={c.etiquetaMini}>Enlace público de acceso</span>
            <code className={c.rutaPortal}>{rutaPortal}</code>
            {moduloActivo && (
              <span className={c.subnotaRuta}>
                Reserva directa sin cuenta: <code>{`${rutaPortal}/reservar`}</code>
              </span>
            )}
            <div className={c.accionesPortal}>
              <button type="button" className={`${estilos.botonSecundario} ${c.botonCompacto}`} onClick={() => void copiarEnlace()}>
                <Icono nombre={copiado ? 'check' : 'enlace'} tamano={15} />
                {copiado ? 'Enlace copiado' : 'Copiar enlace'}
              </button>
              <a href={rutaPortal} target="_blank" rel="noreferrer" className={`${estilos.botonSecundario} ${c.botonCompacto}`}>
                <Icono nombre="flechaDerecha" tamano={15} />
                Abrir portal
              </a>
            </div>
          </div>
        )}

        <p className={c.notaLateral}>Solo el equipo de FlotaÁgil activa o desactiva el módulo de cuentas.</p>
      </section>

      <section className={c.tarjeta} aria-labelledby="titulo-previa-portal">
        <div className={c.cabeceraTarjeta}>
          <div className={c.tituloTarjetaBloque}>
            <span className={c.iconoSeccion} aria-hidden="true">
              <Icono nombre="ojo" tamano={18} />
            </span>
            <div>
              <h2 id="titulo-previa-portal">Vista previa en el portal</h2>
              <p className={c.descripcionTarjeta}>Resumen vivo de emergencia y tiempos.</p>
            </div>
          </div>
        </div>

        <div className={c.bloquePrevia}>
          <span className={c.etiquetaMini}>Botones de emergencia del pasajero</span>
          {efectivos.telefono || efectivos.whatsapp ? (
            <div className={c.previaBotones}>
              <div className={c.pillPrevia} data-visible={Boolean(efectivos.telefono)}>
                <span className={c.pillTitulo}>Llamar a la central</span>
                <span className={c.pillDetalle}>{efectivos.telefono ?? 'Oculto'}</span>
              </div>
              <div className={c.pillPrevia} data-visible={Boolean(efectivos.whatsapp)}>
                <span className={c.pillTitulo}>WhatsApp de la central</span>
                <span className={c.pillDetalle}>
                  {efectivos.whatsapp ? (usaFallbackWhatsapp ? `${efectivos.whatsapp} (usa el teléfono)` : efectivos.whatsapp) : 'Oculto'}
                </span>
              </div>
            </div>
          ) : (
            <p className={c.sinBotones}>Con ambos números vacíos no se muestran botones de emergencia en el portal.</p>
          )}
        </div>

        <dl className={c.listaResumen}>
          <div>
            <dt>Confirmación normal</dt>
            <dd>{horasConfirmacion !== null ? `Hasta ${horasConfirmacion} h (${horasConfirmacion * 60} min) antes` : 'Revisar valor'}</dd>
          </div>
          <div>
            <dt>Plazo corto</dt>
            <dd data-alerta={plazoInconsistente || undefined}>
              {plazoCorto !== null ? (
                plazoInconsistente ? `${plazoCorto} min · excede el plazo normal` : `${plazoCorto} min`
              ) : (
                'Revisar valor'
              )}
            </dd>
          </div>
          <div>
            <dt>Cierre automático</dt>
            <dd>{horasCierre !== null ? `${horasCierre} h tras la recogida` : 'Revisar valor'}</dd>
          </div>
        </dl>
      </section>
    </aside>
  );
}
