import { useState } from 'react';
import { Aviso } from '../../componentes/Aviso';
import { Boton } from '../../diseno/Boton';
import { Dialogo } from '../../diseno/Dialogo';
import { mensajeDeErrorApi } from '../../reservas/errores';
import { useDescargarExcel, type FiltrosReporte, type HojaExcel } from '../api';
import propios from '../reportes.module.css';

/** DC-96: el Excel se arma en la respuesta; un periodo mayor se rechaza. */
const MAXIMO_DIAS_EXCEL = 31;

const HOJAS: { clave: HojaExcel; titulo: string; ayuda: string; marcada: boolean }[] = [
  {
    clave: 'traslados',
    titulo: 'Traslados',
    ayuda: 'Una reserva por fila: fechas, ruta, conductor, de dónde salió el precio, desglose, cobrado y diferencia.',
    marcada: true,
  },
  {
    clave: 'detalle',
    titulo: 'Detalle de cobro',
    ayuda: 'Cada línea del cobro: base, recargos, peajes y ajustes, con su motivo, comprobante y quién lo resolvió.',
    marcada: true,
  },
  {
    clave: 'cierres',
    titulo: 'Cierres de caja',
    ayuda: 'Los cierres hechos en el período: debía cobrar, registrado, reembolso, rendido y diferencias.',
    marcada: true,
  },
  {
    clave: 'resumen',
    titulo: 'Resumen',
    ayuda: 'Totales por día, conductor, método de pago, convenio y origen del precio.',
    marcada: true,
  },
  {
    clave: 'tarifas',
    titulo: 'Tarifas usadas',
    ayuda: 'Las versiones de la tarifa vigentes en el período, resumidas, para auditar un cobro.',
    marcada: false,
  },
];

const fecha = (texto: string) => texto.split('-').reverse().join('-');

function diasDelPeriodo(filtros: FiltrosReporte): number {
  return Math.round((Date.parse(filtros.hasta) - Date.parse(filtros.desde)) / 86_400_000) + 1;
}

interface Props {
  abierto: boolean;
  onCerrar: () => void;
  filtros: FiltrosReporte;
  conductor?: string;
  convenio?: string;
}

/** CC-28 (HU-88): exportar «Traslados y caja» con las hojas elegidas y los filtros de la pantalla. */
export function DialogoExcel({ abierto, onCerrar, filtros, conductor, convenio }: Props) {
  const [hojas, setHojas] = useState<HojaExcel[]>(HOJAS.filter((h) => h.marcada).map((h) => h.clave));
  const descargar = useDescargarExcel();
  const dias = diasDelPeriodo(filtros);
  const muyLargo = dias > MAXIMO_DIAS_EXCEL;

  function cerrar() {
    descargar.reset();
    onCerrar();
  }

  function alternar(clave: HojaExcel) {
    setHojas((actuales) => (actuales.includes(clave) ? actuales.filter((h) => h !== clave) : [...actuales, clave]));
  }

  return (
    <Dialogo abierto={abierto} titulo="Exportar Excel" onCerrar={cerrar}>
      <div className={propios.cuerpoDialogo}>
        <dl className={propios.resumenFiltros} aria-label="Filtros activos">
          <div>
            <dt>Período</dt>
            <dd>
              {fecha(filtros.desde)} al {fecha(filtros.hasta)} ({dias} {dias === 1 ? 'día' : 'días'})
            </dd>
          </div>
          <div>
            <dt>Conductor</dt>
            <dd>{conductor ?? 'Todos'}</dd>
          </div>
          <div>
            <dt>Convenio</dt>
            <dd>{convenio ?? 'Todos'}</dd>
          </div>
        </dl>
        <fieldset className={propios.hojasExcel}>
          <legend>Hojas del archivo</legend>
          {HOJAS.map((hoja) => (
            <label key={hoja.clave} className={propios.hojaExcel}>
              <input type="checkbox" checked={hojas.includes(hoja.clave)} onChange={() => alternar(hoja.clave)} />
              <span>
                <strong>{hoja.titulo}</strong>
                <small>{hoja.ayuda}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {muyLargo ? (
          <Aviso tipo="error">
            El Excel abarca hasta {MAXIMO_DIAS_EXCEL} días. Elige un período más corto o expórtalo por partes.
          </Aviso>
        ) : (
          <p className={propios.avisoTiempo}>Un mes completo puede tardar unos segundos en prepararse.</p>
        )}
        {hojas.length === 0 && <p className={propios.avisoTiempo}>Elige al menos una hoja.</p>}
        {descargar.isError && <Aviso tipo="error">{mensajeDeErrorApi(descargar.error)}</Aviso>}
      </div>
      <div className={propios.pieDialogo}>
        <Boton variante="secundario" onClick={cerrar}>
          Cancelar
        </Boton>
        <Boton
          disabled={muyLargo || hojas.length === 0}
          cargando={descargar.isPending}
          onClick={() =>
            descargar.mutate(
              { filtros, hojas: HOJAS.filter((h) => hojas.includes(h.clave)).map((h) => h.clave) },
              { onSuccess: cerrar },
            )
          }
        >
          {descargar.isPending ? 'Preparando…' : 'Descargar .xlsx'}
        </Boton>
      </div>
    </Dialogo>
  );
}
