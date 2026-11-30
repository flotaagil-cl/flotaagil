import { useState, type FormEvent } from 'react';
import { Icono } from '../componentes/Icono';
import { useAtras } from '../atras';
import { ErrorApi, SinRed, type SesionApp } from '../sesion/sesion';

const MINIMO = 10;

/** Cambio obligatorio de la contraseña temporal (DC-14). Hasta hacerlo, el backend no permite nada más. */
export function CambiarPassword({ sesion, nombre }: { sesion: SesionApp; nombre: string }) {
  return (
    <main>
      <h1>Crea tu contraseña</h1>
      <p>Hola, {nombre}. Ingresaste con una contraseña temporal: elige una propia para continuar.</p>
      <FormularioPassword sesion={sesion} etiquetaActual="Contraseña temporal" textoBoton="Guardar y continuar" distinta="Debe ser distinta de la temporal." />
      <div className="acciones">
        <button type="button" onClick={() => void sesion.logout()}>
          Cerrar sesión
        </button>
      </div>
    </main>
  );
}

/**
 * HU-74 (DC-78): el conductor cambia su contraseña cuando quiera, desde el menú de la app. Pide la actual; al
 * guardar, el backend cierra sus otras sesiones y deja esta con tokens nuevos. Queda en auditoría.
 */
export function CambiarMiPassword({ sesion, volver }: { sesion: SesionApp; volver: () => void }) {
  const [listo, setListo] = useState(false);
  useAtras(volver);
  return (
    <main className="app-pantalla">
      <header className="app-barra">
        <button type="button" className="barra-atras" aria-label="Volver" onClick={volver}>
          <Icono nombre="atras" tamano={22} />
        </button>
        <div className="barra-titulos">
          <h1>Cambiar contraseña</h1>
          <p className="barra-subtitulo">Tu acceso a la app</p>
        </div>
      </header>
      <div className="app-cuerpo">
        {listo ? (
          <div className="tarjeta">
            <p role="status">Listo: tu contraseña cambió. Cerramos tus sesiones en otros teléfonos.</p>
            <button type="button" className="principal" onClick={volver}>
              Volver al inicio
            </button>
          </div>
        ) : (
          <div className="tarjeta">
            <FormularioPassword
              sesion={sesion}
              etiquetaActual="Contraseña actual"
              textoBoton="Cambiar contraseña"
              distinta="Debe ser distinta de la actual."
              alCambiar={() => setListo(true)}
            />
          </div>
        )}
      </div>
    </main>
  );
}

function FormularioPassword({
  sesion,
  etiquetaActual,
  textoBoton,
  distinta,
  alCambiar,
}: {
  sesion: SesionApp;
  etiquetaActual: string;
  textoBoton: string;
  distinta: string;
  alCambiar?: () => void;
}) {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [repetida, setRepetida] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);

  async function cambiar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!actual) locales.password_actual = 'Ingresa tu contraseña actual.';
    if (nueva.length < MINIMO) locales.password_nueva = `Usa al menos ${MINIMO} caracteres.`;
    else if (nueva === actual) locales.password_nueva = distinta;
    if (repetida !== nueva) locales.repetida = 'No coincide con la nueva contraseña.';
    setErrores(locales);
    if (Object.keys(locales).length) return;
    setEnviando(true);
    try {
      await sesion.cambiarPassword(actual, nueva);
      alCambiar?.();
    } catch (error) {
      if (error instanceof ErrorApi && error.estado === 400 && error.cuerpo) {
        setErrores(
          Object.fromEntries(Object.entries(error.cuerpo).map(([campo, valor]) => [campo, ([] as unknown[]).concat(valor).join(' ')])),
        );
      } else {
        setErrores({ general: error instanceof SinRed ? 'No se pudo conectar con el servidor.' : 'No se pudo cambiar la contraseña.' });
      }
      setEnviando(false);
    }
  }

  return (
    <>
      {errores.general && (
        <p className="error alerta-bloque" role="alert">
          <Icono nombre="alerta" tamano={18} />
          <span>{errores.general}</span>
        </p>
      )}
      <form onSubmit={cambiar} noValidate>
        <input
          id="username-cambio"
          name="username"
          type="text"
          autoComplete="username"
          className="solo-lector"
          tabIndex={-1}
          aria-hidden="true"
          readOnly
          value=""
        />
        <CampoClave id="password_actual" etiqueta={etiquetaActual} autoComplete="current-password" value={actual} error={errores.password_actual} onChange={setActual} />
        <CampoClave
          id="password_nueva"
          etiqueta="Nueva contraseña"
          autoComplete="new-password"
          value={nueva}
          error={errores.password_nueva}
          ayuda={`Al menos ${MINIMO} caracteres; evita solo números o palabras comunes.`}
          onChange={setNueva}
        />
        <CampoClave id="repetida" etiqueta="Repite la nueva contraseña" autoComplete="new-password" value={repetida} error={errores.repetida} onChange={setRepetida} />
        <button className="principal" type="submit" disabled={enviando}>
          {enviando ? 'Guardando…' : textoBoton}
        </button>
      </form>
    </>
  );
}

/** Campo de contraseña con botón accesible mostrar/ocultar, ayuda y error enlazados. */
function CampoClave({
  id,
  etiqueta,
  autoComplete,
  value,
  error,
  ayuda,
  onChange,
}: {
  id: string;
  etiqueta: string;
  autoComplete: string;
  value: string;
  error?: string;
  ayuda?: string;
  onChange: (valor: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  const descripcion = error ? `${id}-error` : ayuda ? `${id}-ayuda` : undefined;
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      <div className={error ? 'campo-entrada campo-entrada-error' : 'campo-entrada'}>
        <Icono nombre="candado" tamano={18} className="campo-entrada-icono" />
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={descripcion}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="campo-entrada-accion"
          aria-label={visible ? `Ocultar ${etiqueta.toLowerCase()}` : `Mostrar ${etiqueta.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
        >
          <Icono nombre={visible ? 'ojoCerrado' : 'ojo'} tamano={20} />
        </button>
      </div>
      {error ? (
        <span id={`${id}-error`} className="campo-error">
          {error}
        </span>
      ) : (
        ayuda && (
          <span id={`${id}-ayuda`} className="secundario">
            {ayuda}
          </span>
        )
      )}
    </div>
  );
}
