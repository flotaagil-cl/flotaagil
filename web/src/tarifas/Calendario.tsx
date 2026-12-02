/** CC-28 (pulido): «Calendario» de la pestaña Reglas. Feriados propios de la empresa (los nacionales vienen solos). */

import { useState, type FormEvent } from 'react';
import { Aviso } from '../componentes/Aviso';
import { Boton } from '../diseno/Boton';
import { Icono } from '../diseno/Icono';
import { Campo } from '../formularios/Campo';
import { formatearFecha } from '../hora/hora';
import { useBorrar, useGuardar, useLista } from './api';
import { DialogoQuitar } from './DialogoQuitar';
import { erroresDeCampos, mensajeDeError } from './errores';
import t from './tarifas.module.css';

export function Calendario() {
  const lista = useLista('feriados');
  const guardar = useGuardar('feriados');
  const borrar = useBorrar('feriados');
  const [porQuitar, setPorQuitar] = useState<{ id: number; nombre: string } | null>(null);
  const [fecha, setFecha] = useState('');
  const [nombre, setNombre] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});

  function agregar(evento: FormEvent) {
    evento.preventDefault();
    const locales: Record<string, string> = {};
    if (!fecha) locales.fecha = 'Indica la fecha.';
    if (!nombre.trim()) locales.nombre = 'Indica el motivo.';
    setErrores(locales);
    if (Object.keys(locales).length) return;
    guardar.mutate(
      { fecha, nombre: nombre.trim() },
      {
        onSuccess: () => {
          setFecha('');
          setNombre('');
        },
        onError: (error) => setErrores(erroresDeCampos(error, ['fecha', 'nombre']).campos),
      },
    );
  }

  return (
    <section className={t.seccion} aria-labelledby="feriados-titulo">
      <h2 id="feriados-titulo">Calendario</h2>
      <p className={t.ayuda}>Las reglas con la condición «feriado» usan estos días. Los feriados nacionales ya están incluidos; agrega aquí los propios (por ejemplo, un aniversario de la ciudad).</p>
      <form onSubmit={agregar} className={`${t.barra} ${t.barraFeriados}`} noValidate>
        <Campo etiqueta="Fecha" error={errores.fecha}>
          {(control) => <input {...control} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />}
        </Campo>
        <Campo etiqueta="Motivo" error={errores.nombre}>
          {(control) => <input {...control} maxLength={60} value={nombre} onChange={(e) => setNombre(e.target.value)} />}
        </Campo>
        <Boton type="submit" variante="secundario" cargando={guardar.isPending}>
          Agregar feriado
        </Boton>
      </form>
      {(lista.data ?? []).length > 0 && (
        <ul className={t.chips} aria-label="Feriados de la empresa">
          {lista.data!.map((f) => (
            <li key={f.id} className={t.chip}>
              {formatearFecha(f.fecha)} · {f.nombre}
              <button type="button" className={t.botonIcono} aria-label={`Quitar el feriado ${f.nombre}`} onClick={() => setPorQuitar({ id: f.id, nombre: `el feriado ${formatearFecha(f.fecha)} · ${f.nombre}` })}>
                <Icono nombre="cerrar" tamano={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {borrar.isError && <Aviso tipo="error">{mensajeDeError(borrar.error)}</Aviso>}
      <DialogoQuitar
        que={porQuitar?.nombre ?? null}
        usos="Las reglas y recargos con la condición «feriado» dejarán de aplicar ese día."
        cargando={borrar.isPending}
        onCerrar={() => setPorQuitar(null)}
        onConfirmar={() => borrar.mutate(porQuitar!.id, { onSuccess: () => setPorQuitar(null) })}
      />
    </section>
  );
}
