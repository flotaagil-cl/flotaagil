/**
 * CC-27 (HU-78) y CC-21: apariencia de la empresa, solo del administrador. Paleta del catálogo fijo, logo, nombre de
 * marca e iniciales, con vista previa por pestañas (portal, panel, app y correo). Al guardar, el panel toma el tema
 * sin recargar (la sesión lleva la apariencia).
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { ErrorApi, resultado } from '../api/resultado';
import { Aviso } from '../componentes/Aviso';
import { Cargando } from '../componentes/Cargando';
import panel from '../componentes/panel.module.css';
import { Boton } from '../diseno/Boton';
import { Campo } from '../diseno/Campo';
import { enfocarPrimerError } from '../diseno/enfocarError';
import { Icono } from '../diseno/Icono';
import type { NombreIcono } from '../diseno/iconos';
import type { Apariencia as Datos } from '../diseno/LogoEmpresa';
import { nombreVisible } from '../diseno/marca';
import { PALETA_PREDETERMINADA, PALETAS, type ClavePaleta } from '../diseno/paletas.generado';
import { FallaDeCarga } from '../flota/componentes/comunes';
import { useApi, useSesion } from '../sesion/SesionProvider';
import c from './apariencia.module.css';
import { inicialesValidas, limpiarNombre, MAXIMO_NOMBRE, revisarArchivo, TIPOS } from './archivo';
import { DialogoConfirmacionApariencia, type AccionConfirmacionApariencia } from './DialogoConfirmacionApariencia';
import { VistaPrevia } from './VistaPrevia';

const CANALES: { icono: NombreIcono; texto: string }[] = [
  { icono: 'inicio', texto: 'Panel de operación' },
  { icono: 'usuarios', texto: 'Portal de pasajeros y convenios' },
  { icono: 'volante', texto: 'App del conductor' },
  { icono: 'correo', texto: 'Correos (recuperar contraseña y avisos)' },
];

function mensajeDe(error: unknown): string {
  const cuerpo = error instanceof ErrorApi && error.cuerpo && typeof error.cuerpo === 'object' ? (error.cuerpo as Record<string, unknown>) : {};
  const primero = Object.values(cuerpo).find((v) => Array.isArray(v)) as string[] | undefined;
  return primero?.[0] ?? 'No se pudo guardar. Intenta de nuevo.';
}

function formatearPeso(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

function Encabezado({ insignia }: { insignia?: ReactNode }) {
  return (
    <div className={c.encabezado}>
      <div className={c.tituloBloque}>
        <h1>Apariencia</h1>
        <p className={c.subtitulo}>
          La marca de tu empresa se ve en el panel, el portal del pasajero, la app del conductor y los correos. Cada cambio queda en la auditoría.
        </p>
      </div>
      {insignia}
    </div>
  );
}

export function Apariencia() {
  const api = useApi();
  const consulta = useQuery({ queryKey: ['apariencia'], queryFn: () => resultado(api.GET('/api/apariencia/')) });
  if (consulta.isPending) {
    return (
      <section>
        <Encabezado />
        <Cargando />
      </section>
    );
  }
  if (consulta.isError) {
    return (
      <section>
        <Encabezado />
        <FallaDeCarga error={consulta.error} que="la apariencia" reintentar={() => void consulta.refetch()} />
      </section>
    );
  }
  return <Formulario actual={consulta.data} />;
}

/** Vista local del archivo elegido, antes de subirlo. */
function useVistaDeArchivo(archivo: File | null): string | null {
  const url = useMemo(() => (archivo && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(archivo) : null), [archivo]);
  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL?.(url);
    };
  }, [url]);
  return url;
}

function Formulario({ actual }: { actual: Datos }) {
  const api = useApi();
  const consultas = useQueryClient();
  const { sesion, estado } = useSesion();
  const formularioRef = useRef<HTMLFormElement>(null);
  const [paleta, setPaleta] = useState<ClavePaleta>(actual.paleta);
  const [nombre, setNombre] = useState(actual.nombre_marca);
  const [iniciales, setIniciales] = useState(actual.iniciales);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [errorLogo, setErrorLogo] = useState<string | null>(null);
  const [falla, setFalla] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<AccionConfirmacionApariencia | null>(null);
  const [vuelta, setVuelta] = useState(0); // reinicia el campo de archivo
  const idArchivo = useId();
  const vista = useVistaDeArchivo(archivo);
  const empresa = estado.fase === 'autenticada' ? estado.usuario.empresa : null;

  function aplicar(datos: Datos, mensaje: string) {
    consultas.setQueryData(['apariencia'], datos);
    // El panel toma el tema nuevo sin recargar.
    if (empresa) sesion.actualizarUsuario({ empresa: { ...empresa, apariencia: datos } });
    setAviso(mensaje);
  }

  const guardar = useMutation({
    mutationFn: async (cambios: { paleta?: ClavePaleta; nombre?: string; iniciales?: string; archivo?: File | null }) => {
      let datos = actual;
      if (cambios.archivo) {
        const formulario = new FormData();
        formulario.append('logo', cambios.archivo);
        datos = await resultado(api.POST('/api/apariencia/logo/', { body: {} as never, bodySerializer: () => formulario }));
        setArchivo(null);
        setVuelta((v) => v + 1);
      }
      // Solo se envía lo que cambia.
      const cuerpo = {
        ...(cambios.paleta && cambios.paleta !== datos.paleta && { paleta: cambios.paleta }),
        ...(cambios.nombre !== undefined && cambios.nombre !== datos.nombre_marca && { nombre_marca: cambios.nombre }),
        ...(cambios.iniciales !== undefined && cambios.iniciales !== datos.iniciales && { iniciales: cambios.iniciales }),
      };
      if (Object.keys(cuerpo).length > 0) {
        datos = await resultado(api.PATCH('/api/apariencia/', { body: cuerpo }));
      }
      return datos;
    },
    onSuccess: (datos, cambios) => {
      setPaleta(datos.paleta);
      // «Restablecer» solo toca la paleta: no borra lo que se esté escribiendo.
      if (cambios.nombre !== undefined) setNombre(datos.nombre_marca);
      if (cambios.iniciales !== undefined) setIniciales(datos.iniciales);
      aplicar(datos, 'Cambios guardados.');
    },
    onError: (error) => {
      setFalla(mensajeDe(error));
      void consultas.invalidateQueries({ queryKey: ['apariencia'] });
    },
    onSettled: () => setConfirmando(null),
  });

  const quitar = useMutation({
    mutationFn: () => resultado(api.DELETE('/api/apariencia/logo/')),
    onSuccess: (datos) => {
      setArchivo(null);
      setErrorLogo(null);
      setVuelta((v) => v + 1);
      aplicar(datos, datos.iniciales ? 'Se quitó el logo: se muestran las iniciales.' : 'Se quitó el logo: se usa el de FlotaÁgil.');
    },
    onError: (error) => setFalla(mensajeDe(error)),
    onSettled: () => setConfirmando(null),
  });

  function limpiarAvisos() {
    setAviso(null);
    setFalla(null);
  }

  function elegirArchivo(evento: ChangeEvent<HTMLInputElement>) {
    limpiarAvisos();
    const elegido = evento.target.files?.[0] ?? null;
    const error = elegido ? revisarArchivo(elegido) : null;
    setErrorLogo(error);
    setArchivo(error ? null : elegido);
  }

  function quitarArchivoBorrador() {
    setArchivo(null);
    setErrorLogo(null);
    setVuelta((v) => v + 1);
  }

  function descartarCambios() {
    limpiarAvisos();
    setPaleta(actual.paleta);
    setNombre(actual.nombre_marca);
    setIniciales(actual.iniciales);
    quitarArchivoBorrador();
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    limpiarAvisos();
    if (!inicialesOk) {
      enfocarPrimerError(formularioRef.current);
      return;
    }
    guardar.mutate({ paleta, nombre: nombreLimpio, iniciales, archivo });
  }

  function confirmarAccion() {
    if (!confirmando) return;
    limpiarAvisos();
    if (confirmando === 'quitarLogo') {
      quitar.mutate();
    } else {
      setPaleta(PALETA_PREDETERMINADA);
      guardar.mutate({ paleta: PALETA_PREDETERMINADA });
    }
  }

  const ocupado = guardar.isPending || quitar.isPending;
  const nombreLimpio = limpiarNombre(nombre);
  const inicialesOk = inicialesValidas(iniciales);
  const hayCambios = paleta !== actual.paleta || archivo !== null || nombreLimpio !== actual.nombre_marca || iniciales !== actual.iniciales;
  const razonSocial = empresa?.razon_social ?? 'Tu empresa';
  const logoVisible = vista ?? actual.logo?.panel ?? null;
  const nombrePaletaActual = PALETAS.find((p) => p.clave === actual.paleta)?.nombre ?? actual.paleta;

  return (
    <section>
      <Encabezado
        insignia={
          <span className={c.insigniaEstado} data-estado={hayCambios ? 'borrador' : 'guardado'}>
            <Icono nombre={hayCambios ? 'reloj' : 'paleta'} tamano={14} />
            {hayCambios ? 'Cambios sin guardar' : `Paleta activa: ${nombrePaletaActual}`}
          </span>
        }
      />

      {aviso && (
        <div className={c.avisoEnvoltura}>
          <Aviso>{aviso}</Aviso>
          <button type="button" className={c.botonCerrarAviso} aria-label="Cerrar aviso" onClick={() => setAviso(null)}>
            <Icono nombre="cerrar" tamano={16} />
          </button>
        </div>
      )}

      {falla && (
        <div className={c.avisoEnvoltura}>
          <Aviso tipo="error">{falla}</Aviso>
          <button type="button" className={c.botonCerrarAviso} aria-label="Cerrar aviso" onClick={() => setFalla(null)}>
            <Icono nombre="cerrar" tamano={16} />
          </button>
        </div>
      )}

      <form ref={formularioRef} className={c.formulario} onSubmit={enviar} noValidate>
        <div className={c.distribucion}>
          <div className={c.columnaFormulario}>
            <section className={c.tarjeta} aria-labelledby="titulo-marca">
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="convenios" tamano={18} />
                  </span>
                  <div>
                    <h2 id="titulo-marca">Marca y logo</h2>
                    <p className={c.descripcionTarjeta}>Logo propio, nombre visible e iniciales de respaldo.</p>
                  </div>
                </div>
              </div>

              <div className={c.bloqueLogo}>
                <div className={c.marco}>
                  {logoVisible ? (
                    <img src={logoVisible} alt={vista ? 'Vista previa del logo nuevo' : 'Logo actual'} />
                  ) : (
                    <span className={c.sinLogo}>
                      {actual.iniciales ? `Sin logo propio: se muestran las iniciales ${actual.iniciales}.` : 'Sin logo propio: se usa el de FlotaÁgil.'}
                    </span>
                  )}
                </div>

                <div className={c.controlesLogo}>
                  <div className={c.accionesLogo}>
                    <span className={c.controlArchivo}>
                      <input
                        key={vuelta}
                        id={idArchivo}
                        className="solo-lector"
                        type="file"
                        accept={TIPOS.join(',')}
                        aria-describedby={`${idArchivo}-ayuda`}
                        disabled={ocupado}
                        onChange={elegirArchivo}
                      />
                      <label className={`${panel.botonSecundario} ${c.botonArchivo}`} htmlFor={idArchivo}>
                        <Icono nombre="subir" tamano={16} />
                        {actual.logo ? 'Reemplazar el logo' : 'Subir un logo'}
                      </label>
                    </span>
                    {actual.logo && (
                      <button
                        type="button"
                        className={`${panel.botonPeligro} ${c.botonConIcono}`}
                        disabled={ocupado}
                        onClick={() => {
                          limpiarAvisos();
                          setConfirmando('quitarLogo');
                        }}
                      >
                        <Icono nombre="basurero" tamano={16} />
                        Quitar el logo
                      </button>
                    )}
                  </div>

                  {archivo && (
                    <div className={c.archivoPendiente}>
                      <span className={c.nombreArchivo} title={archivo.name}>
                        {archivo.name}
                      </span>
                      <span className={c.pesoArchivo}>({formatearPeso(archivo.size)})</span>
                      <button type="button" className={c.botonQuitarBorrador} onClick={quitarArchivoBorrador}>
                        Quitar selección
                      </button>
                    </div>
                  )}

                  <p className={c.ayudaLogo} id={`${idArchivo}-ayuda`}>
                    PNG, JPG o WebP, hasta 2 MB y al menos 256 px de ancho. Se recortan los márgenes vacíos. SVG no se acepta.
                  </p>
                </div>
              </div>

              {errorLogo && <Aviso tipo="error">{errorLogo}</Aviso>}

              <div className={c.datos}>
                <div className={c.campoBloque}>
                  <Campo
                    etiqueta="Nombre de marca"
                    maxLength={MAXIMO_NOMBRE}
                    placeholder={razonSocial}
                    autoComplete="off"
                    value={nombre}
                    ayuda="Opcional, hasta 30 caracteres. Si queda vacío se muestra la razón social."
                    onChange={(evento) => {
                      limpiarAvisos();
                      setNombre(evento.target.value);
                    }}
                  />
                  <span className={c.contadorCampo} aria-hidden="true">
                    {nombre.length} / {MAXIMO_NOMBRE}
                  </span>
                </div>

                <div className={c.campoBloque}>
                  <Campo
                    etiqueta="Iniciales"
                    maxLength={3}
                    autoComplete="off"
                    value={iniciales}
                    ayuda="Opcionales, de 1 a 3 letras o números. Se muestran cuando no hay logo."
                    error={inicialesOk ? undefined : 'Usa solo letras o números, sin espacios ni signos.'}
                    onChange={(evento) => {
                      limpiarAvisos();
                      setIniciales(evento.target.value.toUpperCase());
                    }}
                  />
                  <span className={c.contadorCampo} aria-hidden="true">
                    {iniciales.length} / 3
                  </span>
                </div>
              </div>

              {logoVisible && (
                <div className={c.notaRespaldo}>
                  <Icono nombre="info" tamano={16} />
                  <p>Mientras tengas un logo propio activo, las iniciales se guardan como respaldo por si alguna vez quitas el logo.</p>
                </div>
              )}
            </section>

            <fieldset className={c.tarjeta}>
              <legend className="solo-lector">Paleta de colores</legend>
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="paleta" tamano={18} />
                  </span>
                  <div>
                    <h2>Paleta de colores</h2>
                    <p className={c.descripcionTarjeta}>Elige una combinación del catálogo para toda tu empresa.</p>
                  </div>
                </div>
                <button
                  type="button"
                  className={`${panel.botonSecundario} ${c.botonRestablecerPaleta}`}
                  disabled={ocupado || (actual.paleta === PALETA_PREDETERMINADA && paleta === PALETA_PREDETERMINADA)}
                  onClick={() => {
                    limpiarAvisos();
                    setConfirmando('restablecerTiffany');
                  }}
                >
                  Restablecer a Tiffany
                </button>
              </div>

              <div className={c.paletas}>
                {PALETAS.map((opcion) => (
                  <label key={opcion.clave} className={c.paleta} data-paleta={opcion.clave}>
                    <input
                      className="solo-lector"
                      type="radio"
                      name="paleta"
                      value={opcion.clave}
                      checked={paleta === opcion.clave}
                      onChange={() => {
                        limpiarAvisos();
                        setPaleta(opcion.clave);
                      }}
                    />
                    <span className={c.muestra} aria-hidden="true">
                      <span className={c.checkPaleta}>
                        <Icono nombre="check" tamano={12} />
                      </span>
                      <span className={c.claro} />
                    </span>
                    <span className={c.nombrePaletaBloque}>
                      <span className={c.nombre}>{opcion.nombre}</span>
                      {opcion.clave === PALETA_PREDETERMINADA && <span className={c.predeterminada}> (predeterminada)</span>}
                    </span>
                  </label>
                ))}
              </div>

              <div className={c.notaContraste}>
                <Icono nombre="check" tamano={16} />
                <span>Contraste AA garantizado · Los colores de estado (peligro, éxito, revisión) no cambian con la marca.</span>
              </div>
            </fieldset>

            <section className={c.tarjeta} aria-labelledby="titulo-canales">
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="info" tamano={18} />
                  </span>
                  <div>
                    <h2 id="titulo-canales">Dónde se aplica</h2>
                    <p className={c.descripcionTarjeta}>Los cambios guardados se reflejan en todos los canales de tu empresa.</p>
                  </div>
                </div>
              </div>
              <ul className={c.canalesGrid}>
                {CANALES.map((canal) => (
                  <li key={canal.texto}>
                    <span className={c.iconoCanal} aria-hidden="true">
                      <Icono nombre={canal.icono} tamano={14} />
                    </span>
                    <span>{canal.texto}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <aside className={c.columnaPrevia}>
            <section className={c.tarjeta} aria-labelledby="titulo-vista">
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="ojo" tamano={18} />
                  </span>
                  <div>
                    <h2 id="titulo-vista">Vista previa</h2>
                    <p className={c.descripcionTarjeta}>Previsualización en vivo antes de guardar.</p>
                  </div>
                </div>
              </div>
              <VistaPrevia
                paleta={paleta}
                logo={vista ?? actual.logo?.portal ?? null}
                iniciales={iniciales}
                empresa={nombreVisible({ nombre_marca: nombreLimpio }, razonSocial)}
              />
            </section>
          </aside>
        </div>

        <div className={c.barraAcciones}>
          <Boton type="submit" className={c.botonGuardar} cargando={guardar.isPending} disabled={!hayCambios || !inicialesOk || ocupado}>
            Guardar cambios
          </Boton>
          <button type="button" className={panel.botonSecundario} disabled={!hayCambios || ocupado} onClick={descartarCambios}>
            Descartar cambios
          </button>
        </div>
      </form>

      {confirmando && (
        <DialogoConfirmacionApariencia
          accion={confirmando}
          iniciales={actual.iniciales}
          pendiente={ocupado}
          alConfirmar={confirmarAccion}
          alCerrar={() => setConfirmando(null)}
        />
      )}
    </section>
  );
}
