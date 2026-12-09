import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorApi } from '../../api/resultado';
import { Boton } from '../../diseno/Boton';
import { EnlacePrivacidad } from '../../diseno/AvisoPrivacidadModal';
import { Campo, Casilla } from '../../diseno/Campo';
import e from '../../diseno/diseno.module.css';
import { enfocarPrimerError } from '../../diseno/enfocarError';
import { PantallaAcceso } from '../../diseno/PantallaAcceso';
import { Destacado } from '../../diseno/Tarjeta';
import { useTitulo } from '../../diseno/titulo';
import { useCrearCuenta } from '../api';
import { useContextoPortal } from '../contexto';
import { ActivarCuenta } from '../ActivarCuenta';
import { normalizarWhatsapp } from '../telefono';

interface Campos {
  nombre: string;
  apellido: string;
  email: string;
  telefono: string;
  password: string;
}
type Errores = Partial<Record<keyof Campos | 'privacidad' | 'general', string>>;

const MINIMO = 10;

function validar(datos: Campos, privacidad: boolean): Errores {
  const errores: Errores = {};
  for (const campo of Object.keys(datos) as (keyof Campos)[]) {
    if (!datos[campo].trim()) errores[campo] = 'Completa este campo.';
  }
  if (datos.telefono.trim() && !/^\+[1-9]\d{7,14}$/.test(normalizarWhatsapp(datos.telefono))) {
    errores.telefono = 'Revisa el número: 9 dígitos si es de Chile, o con + y el código si es de otro país.';
  }
  if (datos.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(datos.email.trim())) errores.email = 'Ingresa un correo válido.';
  if (datos.password && datos.password.length < MINIMO) errores.password = `Mínimo ${MINIMO} caracteres.`;
  if (!privacidad) errores.privacidad = 'Para crear la cuenta debes aceptar el aviso de privacidad.';
  return errores;
}

/**
 * HU-35 con el diseño de HU-38: cuenta del pasajero en esta empresa. Queda pendiente hasta abrir el enlace que
 * llega al correo (HU-64, DC-61). Mismo endpoint de HU-35; nombre y apellido viajan juntos en `nombre`.
 */
export function CrearCuenta() {
  const { api, empresa, slug } = useContextoPortal();
  useTitulo('Crear cuenta', empresa.razon_social);
  const crear = useCrearCuenta(api, slug);
  const [datos, setDatos] = useState<Campos>({ nombre: '', apellido: '', email: '', telefono: '', password: '' });
  const [privacidad, setPrivacidad] = useState(false);
  const [avisosCorreo, setAvisosCorreo] = useState(false);
  const [trampa, setTrampa] = useState('');
  const [errores, setErrores] = useState<Errores>({});
  const [enviado, setEnviado] = useState<string | null>(null);
  const formularioRef = useRef<HTMLFormElement>(null);
  const ingresar = `/solicitar/${slug}/ingresar`;

  const cambiar = (campo: keyof Campos) => (evento: { target: { value: string } }) => setDatos({ ...datos, [campo]: evento.target.value });

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    const encontrados = validar(datos, privacidad);
    setErrores(encontrados);
    if (Object.keys(encontrados).length) {
      enfocarPrimerError(formularioRef.current);
      return;
    }
    const telefono = normalizarWhatsapp(datos.telefono);
    try {
      await crear.mutateAsync({
        nombre: `${datos.nombre.trim()} ${datos.apellido.trim()}`,
        email: datos.email.trim(),
        telefono,
        password: datos.password,
        acepta_privacidad: privacidad,
        acepta_avisos_correo: avisosCorreo,
        sitio_web: trampa,
      });
      setEnviado(datos.email.trim());
    } catch (error) {
      if (error instanceof ErrorApi && error.estado === 400) {
        const cuerpo = (error.cuerpo ?? {}) as Record<string, string[] | undefined>;
        const delServidor: Errores = {};
        for (const campo of ['nombre', 'email', 'telefono', 'password'] as const) {
          if (cuerpo[campo]?.[0]) delServidor[campo] = cuerpo[campo]![0];
        }
        if (cuerpo.acepta_privacidad?.[0]) delServidor.privacidad = cuerpo.acepta_privacidad[0];
        setErrores(Object.keys(delServidor).length ? delServidor : { general: 'Revisa los datos.' });
        if (Object.keys(delServidor).length) enfocarPrimerError(formularioRef.current);
      } else if (error instanceof ErrorApi && error.estado === 429) {
        setErrores({ general: 'Demasiados intentos. Espera unos minutos e intenta de nuevo.' });
      } else {
        setErrores({ general: 'No se pudo crear la cuenta. Intenta de nuevo.' });
      }
    }
  }

  if (enviado) {
    return (
      <PantallaAcceso titulo="Activa tu cuenta" subtitulo="Un último paso: abre el enlace que te enviamos por correo." movil="hero" volver={{ a: ingresar, texto: 'Volver a ingresar' }}>
        <ActivarCuenta api={api} slug={slug} email={enviado} password={datos.password} correo={enviado} />
      </PantallaAcceso>
    );
  }

  return (
    <PantallaAcceso
      titulo="Crea tu cuenta"
      subtitulo="La necesitas para pedir traslados. Toma menos de un minuto."
      movil="hero"
      volver={{ a: ingresar, texto: 'Volver a ingresar' }}
    >
      <form ref={formularioRef} className={`${e.formulario} ${e.formularioCompacto}`} onSubmit={(evento) => void enviar(evento)} noValidate aria-label="Crea tu cuenta">
        {errores.general && (
          <p className={e.alerta} role="alert">
            {errores.general}
          </p>
        )}
        <div className={e.fila}>
          <Campo etiqueta="Nombre" autoComplete="given-name" placeholder="Tu nombre" value={datos.nombre} onChange={cambiar('nombre')} error={errores.nombre} />
          <Campo etiqueta="Apellido" autoComplete="family-name" placeholder="Tu apellido" value={datos.apellido} onChange={cambiar('apellido')} error={errores.apellido} />
        </div>
        <Campo
          etiqueta="Correo"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="nombre@correo.cl"
          value={datos.email}
          onChange={cambiar('email')}
          error={errores.email}
        />
        <Campo
          etiqueta="Teléfono"
          type="tel"
          autoComplete="tel-national"
          prefijo="+56"
          placeholder="9 1234 5678"
          ayuda="Para avisos de viaje. Chile: 9 dígitos; otro país: + y código."
          value={datos.telefono}
          onChange={cambiar('telefono')}
          error={errores.telefono}
        />
        <Campo
          etiqueta="Contraseña"
          type="password"
          autoComplete="new-password"
          placeholder={`Mínimo ${MINIMO} caracteres`}
          value={datos.password}
          onChange={cambiar('password')}
          error={errores.password}
        />
        <Casilla checked={privacidad} onChange={(evento) => setPrivacidad(evento.target.checked)} error={errores.privacidad}>
          Acepto el{' '}
          <EnlacePrivacidad slug={slug} razonSocial={empresa.razon_social}>
            aviso de privacidad
          </EnlacePrivacidad>{' '}
          de {empresa.razon_social}.
        </Casilla>
        <Casilla checked={avisosCorreo} onChange={(evento) => setAvisosCorreo(evento.target.checked)}>
          Quiero recibir por correo los avisos de mis viajes (conductor asignado, llegada y cancelación). Opcional.
        </Casilla>
        <Destacado icono="mensaje">Te llegará un correo con el enlace para activar tu cuenta. Vale 24 horas.</Destacado>
        <div className="solo-lector" aria-hidden="true">
          <label>
            Sitio web
            <input type="text" name="sitio_web" tabIndex={-1} autoComplete="off" value={trampa} onChange={(evento) => setTrampa(evento.target.value)} />
          </label>
        </div>
        <Boton type="submit" ancho cargando={crear.isPending}>
          {crear.isPending ? 'Enviando…' : 'Crear cuenta'}
        </Boton>
        <div className={e.enlacesPie}>
          <p className={e.nota}>
            ¿Ya tienes cuenta?{' '}
            <Link to={ingresar} className={e.enlace}>
              Ingresar
            </Link>
          </p>
          <Link to={`/solicitar/${slug}/registro-empresa`} className={`${e.enlace} ${e.soloMovil}`}>
            ¿Eres empresa? Registra tu convenio
          </Link>
        </div>
      </form>
    </PantallaAcceso>
  );
}
