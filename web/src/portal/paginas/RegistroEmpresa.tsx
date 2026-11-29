import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorApi } from '../../api/resultado';
import { Boton } from '../../diseno/Boton';
import { Campo } from '../../diseno/Campo';
import { claseBoton } from '../../diseno/clases';
import e from '../../diseno/diseno.module.css';
import { enfocarPrimerError } from '../../diseno/enfocarError';
import { PantallaAcceso } from '../../diseno/PantallaAcceso';
import { Destacado } from '../../diseno/Tarjeta';
import { useTitulo } from '../../diseno/titulo';
import { useRegistrarEmpresa, type RegistroEmpresa as Datos } from '../api';
import { useContextoPortal } from '../contexto';

type Campos = Omit<Datos, 'sitio_web'>;
type Errores = Partial<Record<keyof Campos | 'general', string>>;

const VACIO: Campos = {
  cliente_nombre: '',
  cliente_rut: '',
  direccion: '',
  encargado_nombre: '',
  email: '',
  encargado_telefono: '',
  password: '',
};

const ETIQUETAS: Record<keyof Campos, string> = {
  cliente_nombre: 'Razón social',
  cliente_rut: 'RUT de la empresa',
  direccion: 'Dirección',
  encargado_nombre: 'Nombre del encargado',
  email: 'Correo del encargado',
  encargado_telefono: 'Teléfono del encargado',
  password: 'Contraseña',
};

function validar(datos: Campos): Errores {
  const errores: Errores = {};
  for (const campo of Object.keys(ETIQUETAS) as (keyof Campos)[]) {
    if (!datos[campo].trim()) errores[campo] = 'Completa este campo.';
  }
  if (datos.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(datos.email)) errores.email = 'Ingresa un correo válido.';
  if (datos.encargado_telefono && !/^\+[1-9]\d{7,14}$/.test(datos.encargado_telefono.replace(/\s/g, ''))) {
    errores.encargado_telefono = 'Formato internacional, p. ej. +56912345678.';
  }
  if (datos.password && datos.password.length < 10) errores.password = 'Mínimo 10 caracteres.';
  return errores;
}

/**
 * HU-34 / HU-58 (CC-20): la empresa cliente se registra con PantallaAcceso y queda en revisión hasta que
 * la aprueben. Página pública sin sesión, con el campo trampa y mismos endpoints/reglas de HU-34.
 */
export function RegistroEmpresa() {
  const { api, empresa, slug } = useContextoPortal();
  useTitulo('Registrar convenio', empresa.razon_social);
  const registrar = useRegistrarEmpresa(api, slug);
  const [datos, setDatos] = useState<Campos>(VACIO);
  const [trampa, setTrampa] = useState('');
  const [errores, setErrores] = useState<Errores>({});
  const [listo, setListo] = useState(false);
  const formularioRef = useRef<HTMLFormElement>(null);
  const ingresar = `/solicitar/${slug}/ingresar`;
  const cuenta = `/solicitar/${slug}/cuenta`;

  const cambiar = (campo: keyof Campos) => (evento: { target: { value: string } }) =>
    setDatos((anterior) => ({ ...anterior, [campo]: evento.target.value }));

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    const encontrados = validar(datos);
    setErrores(encontrados);
    if (Object.keys(encontrados).length) {
      enfocarPrimerError(formularioRef.current);
      return;
    }
    try {
      await registrar.mutateAsync({
        ...datos,
        encargado_telefono: datos.encargado_telefono.replace(/\s/g, ''),
        sitio_web: trampa,
      });
      setListo(true);
    } catch (error) {
      if (error instanceof ErrorApi && error.estado === 400) {
        const cuerpo = (error.cuerpo ?? {}) as Record<string, string[] | undefined>;
        const delServidor: Errores = {};
        for (const campo of Object.keys(ETIQUETAS) as (keyof Campos)[]) {
          if (cuerpo[campo]?.[0]) delServidor[campo] = cuerpo[campo]![0];
        }
        setErrores(Object.keys(delServidor).length ? delServidor : { general: 'Revisa los datos.' });
        if (Object.keys(delServidor).length) enfocarPrimerError(formularioRef.current);
      } else if (error instanceof ErrorApi && error.estado === 429) {
        setErrores({ general: 'Demasiados intentos. Espera unos minutos e intenta de nuevo.' });
      } else {
        setErrores({ general: 'No se pudo enviar el registro. Intenta de nuevo.' });
      }
    }
  }

  if (listo) {
    return (
      <PantallaAcceso
        titulo="Registro recibido"
        subtitulo={`${empresa.razon_social} revisará los datos de ${datos.cliente_nombre}.`}
        movil="hero"
        volver={{ a: ingresar, texto: 'Volver a ingresar' }}
      >
        <Destacado icono="check">
          Te avisaremos a <strong>{datos.email}</strong> cuando se apruebe. Mientras tanto puedes iniciar sesión para ver el estado de tu solicitud.
        </Destacado>
        <Link to={`/login?volver=${encodeURIComponent('/mi-convenio')}`} className={claseBoton('principal', true)}>
          Iniciar sesión
        </Link>
        <p className={e.nota}>
          <Link to={ingresar} className={e.enlace}>
            Volver al portal
          </Link>
        </p>
      </PantallaAcceso>
    );
  }

  return (
    <PantallaAcceso
      titulo="Registrar mi empresa"
      subtitulo={`Para pedir viajes a nombre de tu empresa con ${empresa.razon_social}. El registro queda en revisión hasta que lo aprueben.`}
      movil="hero"
      volver={{ a: ingresar, texto: 'Volver a ingresar' }}
    >
      <form ref={formularioRef} className={`${e.formulario} ${e.formularioCompacto}`} onSubmit={(evento) => void enviar(evento)} noValidate aria-label="Registrar mi empresa">
        {errores.general && (
          <p className={e.alerta} role="alert">
            {errores.general}
          </p>
        )}

        <div className={e.grupoCampos}>
          <p className={e.tituloGrupoFormulario}>Datos de la empresa</p>
          <div className={e.filaResponsiva}>
            <Campo
              etiqueta="Razón social"
              autoComplete="organization"
              placeholder="Constructora SpA"
              value={datos.cliente_nombre}
              onChange={cambiar('cliente_nombre')}
              error={errores.cliente_nombre}
            />
            <Campo
              etiqueta="RUT de la empresa"
              placeholder="76.123.456-7"
              value={datos.cliente_rut}
              onChange={cambiar('cliente_rut')}
              error={errores.cliente_rut}
            />
          </div>
          <Campo
            etiqueta="Dirección"
            autoComplete="street-address"
            placeholder="Av. Apoquindo 3000, Las Condes"
            value={datos.direccion}
            onChange={cambiar('direccion')}
            error={errores.direccion}
          />
        </div>

        <div className={e.grupoCampos}>
          <p className={e.tituloGrupoFormulario}>Encargado y acceso</p>
          <div className={e.filaResponsiva}>
            <Campo
              etiqueta="Nombre del encargado"
              autoComplete="name"
              placeholder="Nombre y apellido"
              value={datos.encargado_nombre}
              onChange={cambiar('encargado_nombre')}
              error={errores.encargado_nombre}
            />
            <Campo
              etiqueta="Teléfono del encargado"
              type="tel"
              autoComplete="tel"
              placeholder="+56 9 1234 5678"
              ayuda="Formato internacional con +."
              value={datos.encargado_telefono}
              onChange={cambiar('encargado_telefono')}
              error={errores.encargado_telefono}
            />
          </div>
          <Campo
            etiqueta="Correo del encargado"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="encargado@empresa.cl"
            value={datos.email}
            onChange={cambiar('email')}
            error={errores.email}
          />
          <Campo
            etiqueta="Contraseña"
            type="password"
            autoComplete="new-password"
            placeholder="Mínimo 10 caracteres"
            ayuda="Al menos 10 caracteres para acceder al portal de convenios."
            value={datos.password}
            onChange={cambiar('password')}
            error={errores.password}
          />
        </div>

        <div className="solo-lector" aria-hidden="true">
          <label>
            Sitio web
            <input type="text" name="sitio_web" tabIndex={-1} autoComplete="off" value={trampa} onChange={(evento) => setTrampa(evento.target.value)} />
          </label>
        </div>

        <Boton type="submit" ancho cargando={registrar.isPending}>
          {registrar.isPending ? 'Enviando…' : 'Registrar empresa'}
        </Boton>

        <div className={e.enlacesPie}>
          <p className={e.nota}>
            ¿Ya registraste tu empresa?{' '}
            <Link to={ingresar} className={e.enlace}>
              Ingresar
            </Link>
          </p>
          <p className={e.nota}>
            ¿Viajas por tu cuenta?{' '}
            <Link to={cuenta} className={e.enlace}>
              Crear cuenta personal
            </Link>
          </p>
        </div>
      </form>
    </PantallaAcceso>
  );
}
