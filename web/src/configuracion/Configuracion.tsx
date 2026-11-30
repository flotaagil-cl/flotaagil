/**
 * Configuración de la empresa (DC-68 y CC-23/DC-75): solo el administrador. Números de la central para los
 * botones de emergencia del portal, parámetros de la reserva pública y pase de convenio en el portal base,
 * con mínimos y máximos; cada cambio queda auditado. El módulo de cuentas lo activa el equipo de FlotaÁgil.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ErrorApi, resultado } from '../api/resultado';
import { Aviso } from '../componentes/Aviso';
import { Cargando } from '../componentes/Cargando';
import estilos from '../componentes/panel.module.css';
import { Boton } from '../diseno/Boton';
import { Campo } from '../diseno/Campo';
import { enfocarPrimerError } from '../diseno/enfocarError';
import { Icono } from '../diseno/Icono';
import { FallaDeCarga } from '../flota/componentes/comunes';
import { useApi, useSesion } from '../sesion/SesionProvider';
import c from './configuracion.module.css';
import {
  construirCuerpoGuardar,
  enteroValido,
  hayCambiosFormulario,
  inicializarFormulario,
  NUMEROS_ANTISPAM,
  NUMEROS_CONFIRMACION,
  NUMEROS_CONVENIO,
  validarFormulario,
  type DatosConfiguracion,
  type DefinicionNumero,
} from './parametros';
import { VistaPreviaPortal } from './VistaPreviaPortal';

function Encabezado({ insignia }: { insignia?: ReactNode }) {
  return (
    <div className={c.encabezado}>
      <div className={c.tituloBloque}>
        <h1>Configuración de la empresa</h1>
        <p className={c.subtitulo}>
          Contactos de emergencia, ventanas de reserva y pase de convenio. Cada cambio queda registrado en la auditoría.
        </p>
      </div>
      {insignia}
    </div>
  );
}

export function Configuracion() {
  const api = useApi();
  const consulta = useQuery({ queryKey: ['configuracion-empresa'], queryFn: () => resultado(api.GET('/api/configuracion-empresa/')) });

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
        <FallaDeCarga error={consulta.error} que="la configuración" reintentar={() => void consulta.refetch()} />
      </section>
    );
  }
  return <Formulario inicial={consulta.data} />;
}

function GrupoNumerico({
  definiciones,
  datos,
  errores,
  horasConfirmacion,
  alCambiar,
}: {
  definiciones: DefinicionNumero[];
  datos: Record<string, string>;
  errores: Record<string, string>;
  horasConfirmacion: number | null;
  alCambiar: (campo: string, valor: string) => void;
}) {
  return (
    <div className={c.grillaDos}>
      {definiciones.map(({ campo, etiqueta, min, max, ayuda }) => {
        const extraHoras =
          campo === 'confirmacion_antes_horas' && horasConfirmacion !== null
            ? ` (equivale a ${horasConfirmacion * 60} min)`
            : '';
        return (
          <Campo
            key={campo}
            name={campo}
            etiqueta={etiqueta}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            ayuda={`${ayuda} Entre ${min} y ${max}${extraHoras}.`}
            value={datos[campo] ?? ''}
            error={errores[campo]}
            onChange={(e) => alCambiar(campo, e.target.value)}
          />
        );
      })}
    </div>
  );
}

function Formulario({ inicial }: { inicial: DatosConfiguracion }) {
  const api = useApi();
  const consultas = useQueryClient();
  const { estado } = useSesion();
  const empresa = estado.fase === 'autenticada' ? estado.usuario.empresa : undefined;
  const formularioRef = useRef<HTMLFormElement>(null);

  const [datos, setDatos] = useState<Record<string, string>>(() => inicializarFormulario(inicial));
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [guardado, setGuardado] = useState(false);

  const guardar = useMutation({
    mutationFn: (cuerpo: Partial<DatosConfiguracion>) => resultado(api.PATCH('/api/configuracion-empresa/', { body: cuerpo })),
    onSuccess: (nuevos) => {
      consultas.setQueryData(['configuracion-empresa'], nuevos);
      setDatos(inicializarFormulario(nuevos));
      setErrores({});
      setGuardado(true);
    },
    onError: (error) => {
      const cuerpo = error instanceof ErrorApi && error.cuerpo && typeof error.cuerpo === 'object' ? (error.cuerpo as Record<string, unknown>) : {};
      const porCampo = Object.fromEntries(
        Object.entries(cuerpo)
          .filter(([, valor]) => Array.isArray(valor))
          .map(([campo, valor]) => [campo, String((valor as string[])[0])]),
      );
      if (Object.keys(porCampo).length) {
        setErrores(porCampo);
        enfocarPrimerError(formularioRef.current);
      } else {
        setErrores({ general: 'No se pudo guardar. Intenta de nuevo.' });
      }
    },
  });

  function cambiar(campo: string, valor: string) {
    setDatos((actual) => ({ ...actual, [campo]: valor }));
    setGuardado(false);
    setErrores((actual) => {
      if (!actual[campo] && !actual.general) return actual;
      const copia = { ...actual };
      delete copia[campo];
      delete copia.general;
      return copia;
    });
  }

  function descartarCambios() {
    setDatos(inicializarFormulario(inicial));
    setErrores({});
    setGuardado(false);
  }

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    setGuardado(false);
    const encontrados = validarFormulario(datos);
    setErrores(encontrados);
    if (Object.keys(encontrados).length) {
      enfocarPrimerError(formularioRef.current);
      return;
    }
    guardar.mutate(construirCuerpoGuardar(datos));
  }

  const hayCambios = hayCambiosFormulario(inicial, datos);
  const horasConfirmacion = enteroValido(datos.confirmacion_antes_horas, 1, 168);
  const plazoCorto = enteroValido(datos.confirmacion_plazo_corto_min, 10, 240);
  const horasCierre = enteroValido(datos.cierre_no_confirmada_horas, 1, 48);

  return (
    <section>
      <Encabezado
        insignia={
          <span className={c.insigniaEstado} data-estado={hayCambios ? 'borrador' : 'guardado'}>
            <Icono nombre={hayCambios ? 'reloj' : 'configuracion'} tamano={14} />
            {hayCambios ? 'Cambios sin guardar' : 'Parámetros activos'}
          </span>
        }
      />

      {guardado && !hayCambios && (
        <div className={c.avisoEnvoltura}>
          <Aviso>Cambios guardados.</Aviso>
          <button type="button" className={c.botonCerrarAviso} aria-label="Cerrar aviso" onClick={() => setGuardado(false)}>
            <Icono nombre="cerrar" tamano={16} />
          </button>
        </div>
      )}

      {errores.general && (
        <div className={c.avisoEnvoltura}>
          <Aviso tipo="error">{errores.general}</Aviso>
          <button
            type="button"
            className={c.botonCerrarAviso}
            aria-label="Cerrar aviso"
            onClick={() =>
              setErrores((actual) => {
                const copia = { ...actual };
                delete copia.general;
                return copia;
              })
            }
          >
            <Icono nombre="cerrar" tamano={16} />
          </button>
        </div>
      )}

      <form ref={formularioRef} className={c.formulario} onSubmit={enviar} noValidate>
        <div className={c.distribucion}>
          <div className={c.columnaFormulario}>
            <section className={c.tarjeta} aria-labelledby="titulo-contacto">
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="mensaje" tamano={18} />
                  </span>
                  <div>
                    <h2 id="titulo-contacto">Contacto de emergencia del portal</h2>
                    <p className={c.descripcionTarjeta}>Botones visibles para el pasajero en el portal y en pantallas de error.</p>
                  </div>
                </div>
              </div>
              <p className={c.notaContexto}>
                Vacío, el botón no se muestra al pasajero. Si dejas WhatsApp vacío pero cargas Teléfono, el portal usa el teléfono de la central para ambos botones.
              </p>
              <div className={c.grillaDos}>
                <Campo
                  name="telefono_central"
                  etiqueta="Teléfono de la central"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+56 2 2999 0000"
                  ayuda="Formato internacional E.164, p. ej. +56912345678."
                  value={datos.telefono_central ?? ''}
                  error={errores.telefono_central}
                  onChange={(e) => cambiar('telefono_central', e.target.value)}
                />
                <Campo
                  name="whatsapp_central"
                  etiqueta="WhatsApp de la central"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+56 9 9999 0000"
                  ayuda="Formato internacional E.164. Vacío usa el teléfono."
                  value={datos.whatsapp_central ?? ''}
                  error={errores.whatsapp_central}
                  onChange={(e) => cambiar('whatsapp_central', e.target.value)}
                />
              </div>
            </section>

            <section className={c.tarjeta} aria-labelledby="titulo-reserva">
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="calendario" tamano={18} />
                  </span>
                  <div>
                    <h2 id="titulo-reserva">Reserva pública</h2>
                    <p className={c.descripcionTarjeta}>Plazos de confirmación automática y protección antispam del formulario público.</p>
                  </div>
                </div>
              </div>

              <div className={c.subgrupo}>
                <h3 className={c.tituloSubgrupo}>Confirmación y cierre automático</h3>
                <GrupoNumerico
                  definiciones={NUMEROS_CONFIRMACION}
                  datos={datos}
                  errores={errores}
                  horasConfirmacion={horasConfirmacion}
                  alCambiar={cambiar}
                />
              </div>

              <div className={c.subgrupo}>
                <h3 className={c.tituloSubgrupo}>Límites antispam por hora</h3>
                <GrupoNumerico
                  definiciones={NUMEROS_ANTISPAM}
                  datos={datos}
                  errores={errores}
                  horasConfirmacion={horasConfirmacion}
                  alCambiar={cambiar}
                />
              </div>
            </section>

            <section className={c.tarjeta} aria-labelledby="titulo-convenio">
              <div className={c.cabeceraTarjeta}>
                <div className={c.tituloTarjetaBloque}>
                  <span className={c.iconoSeccion} aria-hidden="true">
                    <Icono nombre="llave" tamano={18} />
                  </span>
                  <div>
                    <h2 id="titulo-convenio">Pase de convenio en el portal</h2>
                    <p className={c.descripcionTarjeta}>Bloqueo por claves erradas, vigencia del pase firmado y cupo por solicitud.</p>
                  </div>
                </div>
              </div>

              <p className={c.notaPlan} data-modo={empresa?.modulo_cuentas ? 'modulo' : 'base'}>
                <Icono nombre={empresa?.modulo_cuentas ? 'info' : 'check'} tamano={16} />
                <span>
                  {empresa?.modulo_cuentas
                    ? 'Tu empresa tiene el módulo de cuentas activo (los convenios ingresan con cuenta propia). Estos parámetros aplican cuando el portal opera en modo base sin cuentas.'
                    : 'Activo en tu portal base: controla los pases firmados emitidos con correo autorizado y clave desde el portal.'}
                </span>
              </p>

              <GrupoNumerico
                definiciones={NUMEROS_CONVENIO}
                datos={datos}
                errores={errores}
                horasConfirmacion={horasConfirmacion}
                alCambiar={cambiar}
              />
            </section>
          </div>

          <VistaPreviaPortal
            empresa={empresa}
            telefono={datos.telefono_central ?? ''}
            whatsapp={datos.whatsapp_central ?? ''}
            horasConfirmacion={horasConfirmacion}
            plazoCorto={plazoCorto}
            horasCierre={horasCierre}
          />

          <div className={c.barraAcciones} data-sucio={hayCambios || undefined}>
            <Boton type="submit" className={c.botonGuardar} cargando={guardar.isPending} disabled={!hayCambios || guardar.isPending}>
              Guardar cambios
            </Boton>
            <button
              type="button"
              className={estilos.botonSecundario}
              disabled={!hayCambios || guardar.isPending}
              onClick={descartarCambios}
            >
              Descartar cambios
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
