import type { Modulo } from '../api/auth';
import type { RolPanel } from './api';

export const ROLES: Record<RolPanel, string> = {
  ADMINISTRADOR: 'Administrador',
  DESPACHADOR: 'Despachador',
};

export const ACCESOS: Record<string, string> = {
  SIN_PASSWORD: 'Sin contraseña',
  TEMPORAL: 'Temporal: debe cambiarla',
  TEMPORAL_VENCIDA: 'Temporal vencida',
  ACTIVA: 'Contraseña propia',
};

// HU-75 (DC-79): Inicio siempre está; Usuarios y Apariencia son solo del administrador.
export const GRUPOS: { titulo: string; modulos: [Modulo, string][] }[] = [
  {
    titulo: 'Del despachador',
    modulos: [
      ['MAPA', 'Mapa'],
      ['RESERVAS', 'Reservas'],
      ['VUELOS', 'Vuelos de hoy'],
      ['CHAT', 'Chat'],
      ['CONVENIOS', 'Convenios'],
    ],
  },
  {
    titulo: 'De administrador',
    modulos: [
      ['VEHICULOS', 'Vehículos'],
      ['CONDUCTORES', 'Conductores'],
      ['CAJA', 'Cierre de caja'],
      ['REPORTES', 'Reportes'],
      ['CONFIGURACION', 'Configuración'],
      // CC-28 (HU-81): no viene activo por defecto.
      ['TARIFAS', 'Tarifas'],
    ],
  },
];

export const ORDEN: Modulo[] = GRUPOS.flatMap((g) => g.modulos.map(([m]) => m));
export const POR_DEFECTO: Modulo[] = GRUPOS[0].modulos.map(([m]) => m);
export const mismos = (a: Modulo[], b: Modulo[]) => a.length === b.length && a.every((m) => b.includes(m));

export interface TemporalUsuario {
  password: string;
  vence: string;
  correo: string;
  nombre: string;
  propia: boolean;
}
