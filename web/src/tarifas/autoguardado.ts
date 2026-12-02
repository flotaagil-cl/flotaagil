/**
 * Pulido de Tarifas: las pestañas se guardan solas en el borrador (al perder el foco o al elegir). Este módulo
 * lleva el estado «Guardando… / Guardado hh:mm» y los cambios aún sin guardar, para pedir confirmación al salir.
 */

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { Guardado } from '../diseno/EstadoGuardado';
import { mensajeDeError } from './errores';

interface Registro {
  /** Marca (o desmarca) que un control tiene cambios escritos que aún no se guardan. */
  marcar: (id: string, pendiente: boolean) => void;
  guardado: Guardado;
  setGuardado: (guardado: Guardado) => void;
}

const sinRegistro: Registro = { marcar: () => {}, guardado: { estado: 'inactivo' }, setGuardado: () => {} };

export const ContextoAutoguardado = createContext<Registro>(sinRegistro);

/** Para el contenedor (Tarifas, Editar regla): el estado que muestra y si hay cambios sin guardar. */
export function useRegistroAutoguardado(): Registro & { hayPendientes: boolean } {
  const [pendientes, setPendientes] = useState<ReadonlySet<string>>(new Set());
  const [guardado, setGuardado] = useState<Guardado>({ estado: 'inactivo' });
  const marcar = useCallback((id: string, pendiente: boolean) => {
    setPendientes((actuales) => {
      if (actuales.has(id) === pendiente) return actuales;
      const nuevos = new Set(actuales);
      if (pendiente) nuevos.add(id);
      else nuevos.delete(id);
      return nuevos;
    });
  }, []);
  return { marcar, guardado, setGuardado, hayPendientes: pendientes.size > 0 || guardado.estado === 'guardando' };
}

/**
 * Para cada pestaña: `guardar(accion)` corre una escritura del borrador y actualiza el estado; `pendiente(true)`
 * marca un campo escrito y no guardado (se limpia al guardar o al desmontar).
 */
export function useAutoguardado() {
  const registro = useContext(ContextoAutoguardado);
  const id = useId();
  const { marcar, setGuardado } = registro;
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      marcar(id, false);
    };
  }, [id, marcar]);

  const guardar = useCallback(
    async (accion: () => Promise<unknown>): Promise<boolean> => {
      setGuardado({ estado: 'guardando' });
      try {
        await accion();
        marcar(id, false);
        setGuardado({ estado: 'guardado', en: new Date() });
        return true;
      } catch (error) {
        setGuardado({ estado: 'error', mensaje: `No se pudo guardar: ${mensajeDeError(error)}` });
        return false;
      }
    },
    [id, marcar, setGuardado],
  );
  const pendiente = useCallback((valor: boolean) => marcar(id, valor), [id, marcar]);
  return { guardar, pendiente };
}
