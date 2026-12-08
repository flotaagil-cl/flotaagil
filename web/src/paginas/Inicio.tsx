import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import type { Modulo } from '../api/auth';
import { Aviso } from '../componentes/Aviso';
import { Icono } from '../diseno/Icono';
import type { NombreIcono } from '../diseno/iconos';
import { AvisoAjustesPorAprobar } from '../reservas/precio/AjustesPorAprobar';
import { tieneModulo } from '../rutas/tabla';
import { useSesion } from '../sesion/SesionProvider';
import { TEXTO_FASE, type FaseIndicadores } from './conexionIndicadores';
import { Indicadores } from './Indicadores';
import estilos from './Inicio.module.css';
import { useIndicadores } from './useIndicadores';

interface Atajo {
  a: string;
  titulo: string;
  texto: string;
  icono: NombreIcono;
  modulo: Modulo;
  alerta?: 'peligro' | 'aviso';
}

const ATAJOS_OPERACION: Atajo[] = [
  {
    a: '/reservas?estado=SOLICITADO',
    titulo: 'Sin asignar',
    texto: 'Solicitadas, todavía sin conductor.',
    icono: 'alerta',
    alerta: 'aviso',
    modulo: 'RESERVAS',
  },
  {
    a: '/mapa',
    titulo: 'Mapa en vivo',
    texto: 'Seguimiento GPS en tiempo real y fila virtual SCL.',
    icono: 'mapa',
    modulo: 'MAPA',
  },
  {
    a: '/vuelos-de-hoy',
    titulo: 'Vuelos de hoy',
    texto: 'Monitoreo de llegadas y ajustes de recogida.',
    icono: 'avion',
    modulo: 'VUELOS',
  },
  {
    a: '/chat',
    titulo: 'Chat de operación',
    texto: 'Mensajes con pasajeros y conductores.',
    icono: 'mensaje',
    modulo: 'CHAT',
  },
  {
    a: '/reservas/contingencia',
    titulo: 'Reserva de contingencia',
    texto: 'Ingreso rápido de hojas manuales.',
    icono: 'historial',
    modulo: 'RESERVAS',
  },
];

/** Indicadores del día (HU-01), accesos rápidos a módulos operativos y resumen administrativo. */
export function Inicio() {
  const { estado } = useSesion();
  const ubicacion = useLocation();
  const [fase, setFase] = useState<FaseIndicadores>('conectando');
  const autenticado = estado.fase === 'autenticada';
  const esAdmin = autenticado && estado.usuario.rol === 'ADMINISTRADOR';
  const resumenAdmin = useIndicadores(esAdmin);

  if (!autenticado) return null;

  // HU-75 (DC-79): cada acceso directo respeta los módulos habilitados del usuario; el aviso llega desde un módulo apagado.
  const conReservas = esAdmin || tieneModulo(estado.usuario.modulos, 'RESERVAS');
  const atajos = ATAJOS_OPERACION.filter((atajo) => esAdmin || tieneModulo(estado.usuario.modulos, atajo.modulo));
  const aviso = (ubicacion.state as { aviso?: string } | null)?.aviso;
  const moduloActivo = estado.usuario.empresa.modulo_cuentas;

  const conveniosEnRevision = resumenAdmin.data?.convenios_en_revision;
  const turnosPorCerrar = resumenAdmin.data?.turnos_por_cerrar;

  return (
    <section className={estilos.pagina}>
      <header className={estilos.cabeceraInicio}>
        <div className={estilos.tituloBloque}>
          <h1>Inicio</h1>
          {/* DC-51 (CC-22): el módulo lo activa FlotaÁgil; aquí solo se informa. */}
          <p className={estilos.subtitulo}>
            <span>Resumen operativo</span>
            <span className={estilos.separador} aria-hidden="true">
              ·
            </span>
            <span>Hola, {estado.usuario.nombre}.</span>
            <span className={estilos.separador} aria-hidden="true">
              ·
            </span>
            <span className={moduloActivo ? estilos.badgeModuloActivo : estilos.badgeModuloInactivo}>
              {moduloActivo ? 'Módulo de convenios activo' : 'Formularios públicos'}
            </span>
          </p>
        </div>

        <div className={estilos.accionesCabecera}>
          <span className={estilos.estadoVivo} data-fase={fase} aria-live="polite">
            <span className={estilos.puntoVivo} aria-hidden="true" />
            {TEXTO_FASE[fase]}
          </span>
          {conReservas && (
            <Link to="/reservas/nueva" className={estilos.boton}>
              <Icono nombre="mas" tamano={18} />
              Nueva reserva
            </Link>
          )}
        </div>
      </header>

      {aviso && <Aviso tipo="error">{aviso}</Aviso>}
      {conReservas && <AvisoAjustesPorAprobar className={estilos.avisoAjustes} />}

      <Indicadores alCambiarFase={setFase} />

      {atajos.length > 0 && (
        <div className={estilos.bloqueAtajos}>
          <h2 className={estilos.tituloSeccion}>Accesos rápidos de gestión</h2>
          <ul className={estilos.atajos} aria-label="Accesos rápidos de gestión">
            {atajos.map((atajo) => (
              <li key={atajo.a}>
                <Link to={atajo.a} className={estilos.tarjetaAtajo} data-alerta={atajo.alerta}>
                  <div className={estilos.cabeceraAtajo}>
                    <span className={estilos.iconoAtajo}>
                      <Icono nombre={atajo.icono} tamano={18} />
                    </span>
                    <Icono nombre="flechaDerecha" tamano={16} className={estilos.flechaAtajo} />
                  </div>
                  <strong>{atajo.titulo}</strong>
                  <span>{atajo.texto}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {esAdmin && (
        <div className={estilos.bloqueAdmin}>
          <div className={estilos.cabeceraAdmin}>
            <h2 className={estilos.tituloSeccion}>Gestión administrativa</h2>
            <span className={estilos.insigniaAdmin}>Administrador</span>
          </div>
          <ul className={estilos.listaAdmin} aria-label="Gestión administrativa">
            <li>
              <Link
                to="/convenios"
                className={estilos.tarjetaAdmin}
                data-pendiente={(conveniosEnRevision ?? 0) > 0 || undefined}
              >
                <span className={estilos.iconoAdmin}>
                  <Icono nombre="convenios" tamano={18} />
                </span>
                <span className={estilos.textoAdmin}>
                  <strong>Convenios en revisión</strong>
                  <span>Solicitudes corporativas pendientes de aprobar o rechazar.</span>
                </span>
                <span className={estilos.metaAdmin}>
                  {conveniosEnRevision !== undefined && (
                    <strong className={estilos.contadorAdmin}>{conveniosEnRevision}</strong>
                  )}
                  <Icono nombre="flechaDerecha" tamano={16} className={estilos.flechaAtajo} />
                </span>
              </Link>
            </li>
            <li>
              <Link
                to="/cierre-caja"
                className={estilos.tarjetaAdmin}
                data-pendiente={(turnosPorCerrar ?? 0) > 0 || undefined}
              >
                <span className={estilos.iconoAdmin}>
                  <Icono nombre="caja" tamano={18} />
                </span>
                <span className={estilos.textoAdmin}>
                  <strong>Turnos por cuadrar</strong>
                  <span>Turnos finalizados pendientes de rendición y cierre de caja.</span>
                </span>
                <span className={estilos.metaAdmin}>
                  {turnosPorCerrar !== undefined && (
                    <strong className={estilos.contadorAdmin}>{turnosPorCerrar}</strong>
                  )}
                  <Icono nombre="flechaDerecha" tamano={16} className={estilos.flechaAtajo} />
                </span>
              </Link>
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}
