import { useState } from 'react';
import { Link } from 'react-router';
import { Aviso } from '../componentes/Aviso';
import estilos from '../componentes/panel.module.css';
import { iniciales } from '../diseno/clases';
import { Icono } from '../diseno/Icono';
import type { NombreIcono } from '../diseno/iconos';
import { Celda, Esqueleto, FallaDeCarga, Paginacion } from '../flota/componentes/comunes';
import { DialogoPassword } from '../flota/componentes/CuentaConductor';
import { formatearFechaHora } from '../hora/hora';
import { mensajeDeErrorApi } from '../reservas/errores';
import { useSesion } from '../sesion/SesionProvider';
import {
  useAccionUsuario,
  useRestablecerUsuario,
  useUsuarios,
  type RolPanel,
  type UsuarioPanel,
} from './api';
import { ACCESOS, ORDEN, ROLES, type TemporalUsuario } from './constantes';
import { DialogoConfirmacionUsuario } from './DialogoConfirmacionUsuario';
import { DialogoFormularioUsuario } from './DialogoFormularioUsuario';
import u from './usuarios.module.css';

type Tono = 'ok' | 'info' | 'revision' | 'peligro' | 'neutro';

const ESTILO_ACCESO: Record<string, { tono: Tono; icono: NombreIcono }> = {
  ACTIVA: { tono: 'ok', icono: 'llave' },
  TEMPORAL: { tono: 'revision', icono: 'reloj' },
  TEMPORAL_VENCIDA: { tono: 'peligro', icono: 'alerta' },
  SIN_PASSWORD: { tono: 'peligro', icono: 'candado' },
};

type Confirmando = { usuario: UsuarioPanel; accion: 'desactivar' | 'restablecer' } | null;
type FiltroEstado = '' | 'activos' | 'desactivados';

/**
 * HU-36: administradores y despachadores de la empresa. Los conductores siguen en su pantalla (HU-10); las
 * cuentas de convenio y pasajero no aparecen. Crear y restablecer muestran la temporal una sola vez (DC-14).
 */
export function Usuarios() {
  const { estado } = useSesion();
  const [pagina, setPagina] = useState(1);
  const lista = useUsuarios(pagina);
  const accion = useAccionUsuario();
  const restablecer = useRestablecerUsuario();

  const [busqueda, setBusqueda] = useState('');
  const [filtroRol, setFiltroRol] = useState<'' | RolPanel>('');
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>('');

  const [creando, setCreando] = useState(false);
  const [editando, setEditando] = useState<UsuarioPanel | null>(null);
  const [confirmando, setConfirmando] = useState<Confirmando>(null);
  const [temporal, setTemporal] = useState<TemporalUsuario | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [falla, setFalla] = useState<string | null>(null);

  const yo = estado.fase === 'autenticada' ? estado.usuario.id : null;
  const termino = busqueda.trim().toLowerCase();
  const conFiltros = Boolean(termino || filtroRol || filtroEstado);

  const resultados = lista.data?.results ?? [];
  const filtrados = resultados.filter((usuario) => {
    if (termino && !usuario.nombre.toLowerCase().includes(termino) && !usuario.email.toLowerCase().includes(termino)) {
      return false;
    }
    if (filtroRol && usuario.rol !== filtroRol) return false;
    if (filtroEstado === 'activos' && !usuario.activo) return false;
    if (filtroEstado === 'desactivados' && usuario.activo) return false;
    return true;
  });

  const esPaginada = Boolean(lista.data?.previous || lista.data?.next);
  const totalAdmins = resultados.filter((usuario) => usuario.rol === 'ADMINISTRADOR').length;
  const totalDespachadores = resultados.filter((usuario) => usuario.rol === 'DESPACHADOR').length;

  function limpiarFiltros() {
    setBusqueda('');
    setFiltroRol('');
    setFiltroEstado('');
  }

  async function confirmar() {
    if (!confirmando) return;
    const { usuario } = confirmando;
    setFalla(null);
    setAviso(null);
    try {
      if (confirmando.accion === 'desactivar') {
        await accion.mutateAsync({ id: usuario.id, accion: 'desactivar' });
        setAviso(`La cuenta de ${usuario.nombre} quedó desactivada: sus sesiones se cerraron.`);
      } else {
        const datos = await restablecer.mutateAsync(usuario.id);
        setTemporal({
          password: datos.password_temporal,
          vence: datos.vence_en,
          correo: usuario.email,
          nombre: usuario.nombre,
          propia: usuario.id === yo,
        });
      }
    } catch (error) {
      setFalla(mensajeDeErrorApi(error));
    } finally {
      setConfirmando(null);
    }
  }

  async function activar(usuario: UsuarioPanel) {
    setFalla(null);
    setAviso(null);
    try {
      await accion.mutateAsync({ id: usuario.id, accion: 'activar' });
      setAviso(`La cuenta de ${usuario.nombre} quedó activa.`);
    } catch (error) {
      setFalla(mensajeDeErrorApi(error));
    }
  }

  return (
    <section>
      <div className={u.encabezado}>
        <div className={u.tituloBloque}>
          <h1>Usuarios</h1>
          <p className={u.subtitulo}>
            Administradores y despachadores de tu empresa. Los conductores se administran en{' '}
            <Link to="/conductores" className={u.enlaceSubtitulo}>
              Conductores
            </Link>
            .
          </p>
        </div>
        <button
          type="button"
          className={`${estilos.boton} ${u.botonConIcono}`}
          onClick={() => {
            setAviso(null);
            setFalla(null);
            setEditando(null);
            setCreando(true);
          }}
        >
          <Icono nombre="mas" tamano={16} />
          Nuevo usuario
        </button>
      </div>

      {aviso && (
        <div className={u.avisoEnvoltura}>
          <Aviso>{aviso}</Aviso>
          <button type="button" className={u.botonCerrarAviso} aria-label="Cerrar aviso" onClick={() => setAviso(null)}>
            <Icono nombre="cerrar" tamano={16} />
          </button>
        </div>
      )}

      {falla && (
        <div className={u.avisoEnvoltura}>
          <Aviso tipo="error">{falla}</Aviso>
          <button type="button" className={u.botonCerrarAviso} aria-label="Cerrar aviso" onClick={() => setFalla(null)}>
            <Icono nombre="cerrar" tamano={16} />
          </button>
        </div>
      )}

      {lista.data && (
        <>
          <div className={u.resumenMetricas} aria-label="Resumen de usuarios">
            <div className={`${u.tarjetaMetrica} ${u.tarjetaMetricaDestacada}`}>
              <span className={u.etiquetaMetrica}>Usuarios del panel</span>
              <strong className={u.valorMetrica}>{lista.data.count}</strong>
            </div>
            <div className={u.tarjetaMetrica}>
              <span className={u.etiquetaMetrica}>{esPaginada ? 'Administradores (página)' : 'Administradores'}</span>
              <strong className={u.valorMetrica}>{totalAdmins}</strong>
            </div>
            <div className={u.tarjetaMetrica}>
              <span className={u.etiquetaMetrica}>{esPaginada ? 'Despachadores (página)' : 'Despachadores'}</span>
              <strong className={u.valorMetrica}>{totalDespachadores}</strong>
            </div>
          </div>

          <div className={u.filtros}>
            <div className={u.filaFiltros} role="search" aria-label="Filtrar usuarios">
              <label className={u.campoBuscar} htmlFor="usuarios-buscar">
                Buscar
                <input
                  id="usuarios-buscar"
                  name="buscar"
                  type="search"
                  className={u.control}
                  placeholder="Nombre o correo"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                />
              </label>
              <label className={u.campoSelect} htmlFor="usuarios-rol">
                Rol
                <select
                  id="usuarios-rol"
                  name="rol"
                  className={u.control}
                  value={filtroRol}
                  onChange={(e) => setFiltroRol(e.target.value as '' | RolPanel)}
                >
                  <option value="">Todos</option>
                  <option value="ADMINISTRADOR">Administrador</option>
                  <option value="DESPACHADOR">Despachador</option>
                </select>
              </label>
              <label className={u.campoSelect} htmlFor="usuarios-estado">
                Estado
                <select
                  id="usuarios-estado"
                  name="estado"
                  className={u.control}
                  value={filtroEstado}
                  onChange={(e) => setFiltroEstado(e.target.value as FiltroEstado)}
                >
                  <option value="">Todos</option>
                  <option value="activos">Activos</option>
                  <option value="desactivados">Desactivados</option>
                </select>
              </label>
              {conFiltros && (
                <button type="button" className={u.botonLimpiar} onClick={limpiarFiltros}>
                  <Icono nombre="cerrar" tamano={15} />
                  Limpiar
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {lista.isPending ? (
        <Esqueleto etiqueta="Cargando usuarios" columnas={5} />
      ) : lista.isError ? (
        <FallaDeCarga error={lista.error} que="los usuarios" reintentar={() => void lista.refetch()} />
      ) : filtrados.length === 0 ? (
        <div className={u.vacioFiltrado}>
          <div className={u.iconoVacio} aria-hidden="true">
            <Icono nombre="usuarios" tamano={22} />
          </div>
          <p>{conFiltros ? 'Ningún usuario coincide con los filtros.' : 'Aún no hay usuarios registrados.'}</p>
          {conFiltros && (
            <button type="button" className={estilos.botonSecundario} onClick={limpiarFiltros}>
              Quitar filtros
            </button>
          )}
        </div>
      ) : (
        <>
          <p className={estilos.resumen} aria-live="polite">
            <span>
              {filtrados.length === lista.data.count
                ? `${lista.data.count} ${lista.data.count === 1 ? 'usuario' : 'usuarios'}`
                : `Mostrando ${filtrados.length} de ${lista.data.count} usuarios`}
            </span>
            {lista.isFetching && <span>Actualizando…</span>}
          </p>
          <div className={u.contenedorTabla}>
            <table className={u.tablaUsuarios} aria-label="Usuarios del panel" aria-busy={lista.isFetching || undefined}>
              <thead>
                <tr>
                  <th scope="col">Usuario</th>
                  <th scope="col">Rol</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Último ingreso</th>
                  <th scope="col" className={u.colAccion}>
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((usuario) => {
                  const esYo = usuario.id === yo;
                  const estiloAcceso = ESTILO_ACCESO[usuario.acceso] ?? { tono: 'neutro' as const, icono: 'info' as const };
                  return (
                    <tr key={usuario.id}>
                      <td data-titulo="Usuario" className={u.celdaPrincipal}>
                        <div className={u.celdaUsuario}>
                          <span className={u.avatar} aria-hidden="true">
                            {iniciales(usuario.nombre)}
                          </span>
                          <div className={u.identidadUsuario}>
                            <div className={u.nombreFila}>
                              <span className={u.nombreUsuario}>{usuario.nombre}</span>
                              {esYo && <span className={u.etiquetaTu}>Tú</span>}
                            </div>
                            <span className={u.correoUsuario}>{usuario.email}</span>
                          </div>
                        </div>
                      </td>
                      <Celda titulo="Rol">
                        <div className={u.celdaApilada}>
                          <span className={u.badge} data-tono={usuario.rol === 'ADMINISTRADOR' ? 'info' : 'neutro'}>
                            {ROLES[usuario.rol as RolPanel]}
                          </span>
                          {usuario.rol === 'DESPACHADOR' && (
                            <span className={u.metaSecundaria}>{`${usuario.modulos.length} de ${ORDEN.length} módulos`}</span>
                          )}
                        </div>
                      </Celda>
                      <Celda titulo="Estado">
                        <div className={u.celdaEstados}>
                          <span className={u.badge} data-tono={usuario.activo ? 'ok' : 'neutro'}>
                            <Icono nombre={usuario.activo ? 'check' : 'cerrar'} tamano={13} />
                            {usuario.activo ? 'Activo' : 'Desactivado'}
                          </span>
                          <span className={u.badge} data-tono={estiloAcceso.tono}>
                            <Icono nombre={estiloAcceso.icono} tamano={13} />
                            {ACCESOS[usuario.acceso] ?? usuario.acceso}
                          </span>
                        </div>
                      </Celda>
                      <Celda titulo="Último ingreso">
                        {usuario.last_login ? (
                          <span className={u.fechaHora}>{formatearFechaHora(usuario.last_login)}</span>
                        ) : (
                          <span className={u.sinDato}>Todavía no ingresa</span>
                        )}
                      </Celda>
                      <Celda titulo="Acciones" className={u.colAccion}>
                        <div className={u.accionesFila}>
                          <button
                            type="button"
                            className={u.botonAccion}
                            onClick={() => {
                              setAviso(null);
                              setFalla(null);
                              setCreando(false);
                              setEditando(usuario);
                            }}
                          >
                            Editar
                          </button>
                          {usuario.activo ? (
                            !esYo && (
                              <button
                                type="button"
                                className={u.botonAccionPeligro}
                                onClick={() => {
                                  setAviso(null);
                                  setFalla(null);
                                  setConfirmando({ usuario, accion: 'desactivar' });
                                }}
                              >
                                Desactivar
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              className={u.botonAccion}
                              disabled={accion.isPending}
                              onClick={() => void activar(usuario)}
                            >
                              Activar
                            </button>
                          )}
                          {usuario.activo && (
                            <button
                              type="button"
                              className={u.botonAccion}
                              onClick={() => {
                                setAviso(null);
                                setFalla(null);
                                setConfirmando({ usuario, accion: 'restablecer' });
                              }}
                            >
                              Restablecer contraseña
                            </button>
                          )}
                        </div>
                      </Celda>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Paginacion
            anterior={Boolean(lista.data.previous)}
            siguiente={Boolean(lista.data.next)}
            pagina={pagina}
            ir={setPagina}
          />
        </>
      )}

      {(creando || editando) && (
        <DialogoFormularioUsuario
          key={editando ? `editar-${editando.id}` : 'nuevo'}
          usuario={editando}
          esYo={editando?.id === yo}
          alCerrar={() => {
            setCreando(false);
            setEditando(null);
          }}
          alCrear={(t) => setTemporal(t)}
          alGuardar={(m) => setAviso(m)}
        />
      )}

      {confirmando && (
        <DialogoConfirmacionUsuario
          usuario={confirmando.usuario}
          accion={confirmando.accion}
          esYo={confirmando.usuario.id === yo}
          pendiente={accion.isPending || restablecer.isPending}
          alConfirmar={() => void confirmar()}
          alCerrar={() => setConfirmando(null)}
        />
      )}

      {temporal && (
        <DialogoPassword
          password={temporal.password}
          vence={temporal.vence}
          correo={temporal.correo}
          quien={`a ${temporal.nombre}`}
          propia={temporal.propia}
          alCerrar={() => setTemporal(null)}
        />
      )}
    </section>
  );
}
