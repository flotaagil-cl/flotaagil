/** Pulido de Tarifas: comuna o zona con búsqueda (combobox accesible: flechas, Enter y Esc). */

import { useId, useMemo, useRef, useState } from 'react';
import { useComunas, useLista } from './api';
import t from './tarifas.module.css';

interface Opcion {
  valor: string;
  texto: string;
  grupo: 'Zona' | 'Comuna';
}

const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

interface Props {
  etiqueta: string;
  /** «z:<id de zona>» o «c:<código CUT>»; vacío si no se eligió. */
  valor: string;
  onCambiar: (valor: string) => void;
  error?: string;
}

export function CampoLugar({ etiqueta, valor, onCambiar, error }: Props) {
  const id = useId();
  const zonas = useLista('zonas');
  const comunas = useComunas();
  const opciones = useMemo<Opcion[]>(
    () => [
      ...(zonas.data ?? []).map((z) => ({ valor: `z:${z.id}`, texto: z.nombre, grupo: 'Zona' as const })),
      ...(comunas.data ?? []).map((c) => ({ valor: `c:${c.codigo}`, texto: c.nombre, grupo: 'Comuna' as const })),
    ],
    [zonas.data, comunas.data],
  );
  const elegida = opciones.find((o) => o.valor === valor);
  const [texto, setTexto] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(0);
  const entrada = useRef<HTMLInputElement>(null);
  const visible = texto ?? (elegida ? elegida.texto : '');
  const filtradas = useMemo(() => {
    const termino = normalizar(texto ?? '');
    return (termino ? opciones.filter((o) => normalizar(o.texto).includes(termino)) : opciones).slice(0, 40);
  }, [opciones, texto]);

  function elegir(opcion: Opcion) {
    onCambiar(opcion.valor);
    setTexto(null);
    setAbierto(false);
  }

  function tecla(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === 'ArrowDown' || evento.key === 'ArrowUp') {
      evento.preventDefault();
      setAbierto(true);
      const paso = evento.key === 'ArrowDown' ? 1 : -1;
      setActiva((i) => (filtradas.length ? (i + paso + filtradas.length) % filtradas.length : 0));
    } else if (evento.key === 'Enter' && abierto && filtradas[activa]) {
      evento.preventDefault();
      elegir(filtradas[activa]);
    } else if (evento.key === 'Escape') {
      setAbierto(false);
      setTexto(null);
    }
  }

  const describe = error ? `${id}-error` : undefined;
  return (
    <div className={t.campoLugar}>
      <label htmlFor={id} className={t.etiquetaCampo}>
        {etiqueta}
      </label>
      <input
        ref={entrada}
        id={id}
        role="combobox"
        aria-expanded={abierto}
        aria-controls={`${id}-lista`}
        aria-autocomplete="list"
        aria-activedescendant={abierto && filtradas[activa] ? `${id}-${activa}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe}
        placeholder="Escribe para buscar una comuna o zona"
        autoComplete="off"
        value={visible}
        onChange={(e) => {
          setTexto(e.target.value);
          setActiva(0);
          setAbierto(true);
        }}
        onClick={() => setAbierto(true)}
        onBlur={() => {
          setAbierto(false);
          setTexto(null);
        }}
        onKeyDown={tecla}
      />
      {abierto && (
        <ul id={`${id}-lista`} role="listbox" aria-label={etiqueta} className={t.listaLugar}>
          {filtradas.length === 0 && <li className={t.sinOpciones}>Ninguna comuna o zona con ese nombre.</li>}
          {filtradas.map((o, i) => (
            <li
              key={o.valor}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o.valor === valor}
              data-activa={i === activa || undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                elegir(o);
              }}
            >
              {o.texto} <span className={t.grupoLugar}>{o.grupo}</span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p id={`${id}-error`} className={t.errorCampo} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
