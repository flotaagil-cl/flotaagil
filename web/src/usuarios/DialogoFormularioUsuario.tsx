import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Modulo } from '../api/auth';
import { ErrorApi } from '../api/resultado';
import { Aviso } from '../componentes/Aviso';
import estilos from '../componentes/panel.module.css';
import { enfocarPrimerError } from '../diseno/enfocarError';
import { Icono } from '../diseno/Icono';
import { Campo } from '../formularios/Campo';
import { mensajeDeErrorApi } from '../reservas/errores';
import { useCrearUsuario, useEditarUsuario, type RolPanel, type UsuarioPanel } from './api';
import { GRUPOS, ORDEN, POR_DEFECTO, mismos, type TemporalUsuario } from './constantes';
import u from './usuarios.module.css';

interface Props {
  usuario: UsuarioPanel | null;
  esYo: boolean;
  alCerrar: () => void;
  alCrear: (temporal: TemporalUsuario) => void;
  alGuardar: (mensaje: string) => void;
}

/** Modal de creación y edición de usuarios del panel (HU-36, HU-75). */
export function DialogoFormularioUsuario({ usuario, esYo, alCerrar, alCrear, alGuardar }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const crear = useCrearUsuario();
  const editar = useEditarUsuario();
  const ocupado = crear.isPending || editar.isPending;

  const [nombre, setNombre] = useState(usuario?.nombre ?? '');
  const [email, setEmail] = useState(usuario?.email ?? '');
  const [rol, setRol] = useState<RolPanel>((usuario?.rol as RolPanel) ?? 'DESPACHADOR');
  const [modulos, setModulos] = useState<Modulo[]>(usuario?.rol === 'DESPACHADOR' ? usuario.modulos : POR_DEFECTO);
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [falla, setFalla] = useState<string | null>(null);

  useEffect(() => {
    const elemento = dialogo.current;
    if (!elemento || elemento.open) return;
    if (typeof elemento.showModal === 'function') elemento.showModal();
    else elemento.setAttribute('open', '');
    return () => {
      if (typeof elemento.close === 'function') elemento.close();
      else elemento.removeAttribute('open');
    };
  }, []);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    const e: Record<string, string> = {};
    if (!nombre.trim()) e.nombre = 'Ingresa el nombre.';
    if (!usuario && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) e.email = 'Ingresa un correo válido.';
    setErrores(e);
    setFalla(null);
    if (Object.keys(e).length) {
      enfocarPrimerError(formulario.current);
      return;
    }
    try {
      const elegidos = ORDEN.filter((m) => modulos.includes(m));
      if (usuario) {
        // Cambiar el rol o los módulos cierra sus sesiones en el servidor para aplicar los permisos.
        const cambiaModulos = rol === 'DESPACHADOR' && (rol !== usuario.rol || !mismos(elegidos, usuario.modulos));
        await editar.mutateAsync({
          id: usuario.id,
          nombre: nombre.trim(),
          ...(rol !== usuario.rol && { rol }),
          ...(cambiaModulos && { modulos: elegidos }),
        });
        alGuardar(
          cambiaModulos || rol !== usuario.rol
            ? 'Cambios guardados: sus sesiones se cerraron para aplicar los permisos.'
            : 'Cambios guardados.',
        );
      } else {
        const creado = await crear.mutateAsync({
          nombre: nombre.trim(),
          email: email.trim(),
          rol,
          ...(rol === 'DESPACHADOR' && { modulos: elegidos }),
        });
        alCrear({
          password: creado.password_temporal,
          vence: creado.vence_en,
          correo: creado.email,
          nombre: creado.nombre,
          propia: false,
        });
      }
      alCerrar();
    } catch (error) {
      if (error instanceof ErrorApi && error.estado === 400) {
        const cuerpo = (error.cuerpo ?? {}) as Record<string, string[] | undefined>;
        setErrores({
          ...(cuerpo.email?.[0] && { email: cuerpo.email[0] }),
          ...(cuerpo.nombre?.[0] && { nombre: cuerpo.nombre[0] }),
        });
        enfocarPrimerError(formulario.current);
      } else {
        setFalla(mensajeDeErrorApi(error));
      }
    }
  }

  return (
    <dialog
      ref={dialogo}
      className={`${estilos.dialogo} ${u.dialogoFormulario}`}
      aria-labelledby="titulo-form-usuario"
      onCancel={(evento) => {
        evento.preventDefault();
        if (!ocupado) alCerrar();
      }}
      onMouseDown={(evento) => {
        if (evento.target === evento.currentTarget && !ocupado) alCerrar();
      }}
    >
      <form
        ref={formulario}
        className={u.formularioModal}
        onSubmit={(e) => void enviar(e)}
        noValidate
        aria-label={usuario ? 'Editar usuario' : 'Nuevo usuario'}
      >
        <div className={u.cabeceraDialogo}>
          <div className={u.tituloDialogoBloque}>
            <div className={u.iconoDialogo} data-tono="info" aria-hidden="true">
              <Icono nombre="usuario" tamano={20} />
            </div>
            <div>
              <h2 id="titulo-form-usuario">{usuario ? `Editar a ${usuario.nombre}` : 'Nuevo usuario'}</h2>
              <p className={u.subtituloDialogo}>
                {usuario ? 'Actualiza el nombre, rol o permisos de acceso al panel.' : 'Configura los datos y permisos de la nueva cuenta.'}
              </p>
            </div>
          </div>
          <button type="button" className={u.botonCerrarDialogo} aria-label="Cerrar" disabled={ocupado} onClick={alCerrar}>
            <Icono nombre="cerrar" tamano={18} />
          </button>
        </div>

        {falla && <Aviso tipo="error">{falla}</Aviso>}

        <div className={u.grillaCampos}>
          {usuario && (
            <div className={`${u.datoSoloLectura} ${u.campoAncho}`}>
              <div className={u.datoSoloLecturaTexto}>
                <span className={u.datoSoloLecturaEtiqueta}>Correo de acceso</span>
                <span className={u.datoSoloLecturaValor}>{usuario.email}</span>
              </div>
              <Icono nombre="candado" tamano={18} className={u.datoSoloLecturaIcono} />
            </div>
          )}

          <Campo etiqueta="Nombre" error={errores.nombre}>
            {(control) => (
              <input
                {...control}
                maxLength={80}
                placeholder="Ej. María González"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
              />
            )}
          </Campo>

          {!usuario && (
            <Campo etiqueta="Correo" error={errores.email}>
              {(control) => (
                <input
                  {...control}
                  type="email"
                  maxLength={120}
                  placeholder="nombre@empresa.cl"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              )}
            </Campo>
          )}

          <Campo etiqueta="Rol" ancho={!usuario} ayuda={esYo ? 'No puedes cambiar tu propio rol.' : undefined}>
            {(control) => (
              <select
                {...control}
                className={esYo ? u.selectDeshabilitado : undefined}
                value={rol}
                disabled={esYo}
                onChange={(e) => setRol(e.target.value as RolPanel)}
              >
                <option value="DESPACHADOR">Despachador</option>
                <option value="ADMINISTRADOR">Administrador</option>
              </select>
            )}
          </Campo>
        </div>

        {!usuario && (
          <div className={u.notaInfo}>
            <Icono nombre="info" tamano={18} />
            <p>Al crear la cuenta se generará una contraseña temporal válida por 72 horas que se mostrará una sola vez.</p>
          </div>
        )}

        {rol === 'DESPACHADOR' ? (
          <fieldset className={u.bloqueModulos}>
            <legend>Módulos</legend>
            <div className={u.encabezadoModulos}>
              <p className={u.ayudaModulos}>Inicio siempre está disponible. Usuarios y Apariencia son solo del administrador.</p>
              <span className={u.conteoModulos}>
                {modulos.length} de {ORDEN.length} seleccionados
              </span>
            </div>
            <div className={u.atajosModulos}>
              <button type="button" className={u.botonAtajo} onClick={() => setModulos(POR_DEFECTO)}>
                Solo operación
              </button>
              <button type="button" className={u.botonAtajo} onClick={() => setModulos(ORDEN)}>
                Todos
              </button>
              <button type="button" className={u.botonAtajo} onClick={() => setModulos([])}>
                Limpiar
              </button>
            </div>
            {GRUPOS.map((grupo) => (
              <fieldset key={grupo.titulo} className={u.grupoModulos}>
                <legend>{grupo.titulo}</legend>
                <div className={u.gridModulos}>
                  {grupo.modulos.map(([modulo, etiqueta]) => {
                    const activo = modulos.includes(modulo);
                    return (
                      <label key={modulo} className={u.tarjetaModulo} data-activo={activo}>
                        <input
                          type="checkbox"
                          checked={activo}
                          onChange={(e) =>
                            setModulos((actuales) =>
                              e.target.checked ? [...actuales, modulo] : actuales.filter((m) => m !== modulo),
                            )
                          }
                        />
                        <span>{etiqueta}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </fieldset>
        ) : (
          <div className={u.notaInfo}>
            <Icono nombre="info" tamano={18} />
            <p>Los administradores tienen acceso completo a todos los módulos del panel, incluidos Usuarios y Apariencia.</p>
          </div>
        )}

        <div className={u.pieDialogo}>
          <button type="button" className={estilos.botonSecundario} disabled={ocupado} onClick={alCerrar}>
            Cancelar
          </button>
          <button type="submit" className={estilos.boton} disabled={ocupado}>
            {ocupado ? 'Guardando…' : usuario ? 'Guardar' : 'Crear usuario'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
