/** Controles de diseno/ para el pulido de Tarifas (CC-28): burbuja, monto, menú, interruptor y guardado. */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CampoMonto } from './CampoMonto';
import { EstadoGuardado } from './EstadoGuardado';
import { Interruptor } from './Interruptor';
import { AvisoDesplegable } from './AvisoDesplegable';
import { MenuAcciones } from './MenuAcciones';
import { montoConSigno, textoMonto } from './monto';
import { Tooltip } from './Tooltip';

describe('Tooltip', () => {
  it('se asocia al control y aparece con el foco; Esc la oculta', async () => {
    render(<Tooltip texto="Se revisa antes que la siguiente">{(props) => <button {...props}>↑ Antes</button>}</Tooltip>);
    const boton = screen.getByRole('button', { name: '↑ Antes' });
    expect(boton).toHaveAccessibleDescription('Se revisa antes que la siguiente');
    const burbuja = screen.getByRole('tooltip', { hidden: true });
    expect(burbuja).toHaveAttribute('data-visible', 'false');
    await userEvent.tab();
    expect(burbuja).toHaveAttribute('data-visible', 'true');
    await userEvent.keyboard('{Escape}');
    expect(burbuja).toHaveAttribute('data-visible', 'false');
  });
});

describe('CampoMonto', () => {
  function Monto({ onCambiar }: { onCambiar: (v: number | null) => void }) {
    const [valor, setValor] = useState<number | null>(null);
    return (
      <CampoMonto
        etiqueta="Precio"
        valor={valor}
        placeholder="Sin mínimo"
        onCambiar={(v) => {
          setValor(v);
          onCambiar(v);
        }}
      />
    );
  }

  it('muestra los pesos mientras se tipea y entrega el entero', async () => {
    const onCambiar = vi.fn();
    render(<Monto onCambiar={onCambiar} />);
    const campo = screen.getByLabelText('Precio');
    expect(campo).toHaveAttribute('placeholder', 'Sin mínimo');
    await userEvent.type(campo, '23000');
    expect(campo).toHaveValue('$23.000');
    expect(onCambiar).toHaveBeenLastCalledWith(23000);
    await userEvent.clear(campo);
    expect(onCambiar).toHaveBeenLastCalledWith(null);
  });

  it('formatea con y sin signo', () => {
    expect([textoMonto(1500), textoMonto(null), montoConSigno(2000), montoConSigno(-500), montoConSigno(0)]).toEqual([
      '$1.500',
      '',
      '+$2.000',
      '−$500',
      '$0',
    ]);
  });
});

describe('MenuAcciones', () => {
  it('se abre, se recorre con flechas, elige y devuelve el foco', async () => {
    const duplicar = vi.fn();
    render(
      <MenuAcciones
        etiqueta="Más acciones de Nocturno"
        opciones={[
          { texto: 'Duplicar', onSeleccionar: duplicar },
          { texto: 'Desactivar', onSeleccionar: vi.fn(), peligro: true },
        ]}
      />,
    );
    const boton = screen.getByRole('button', { name: 'Más acciones de Nocturno' });
    await userEvent.click(boton);
    expect(boton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: 'Duplicar' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Desactivar' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(duplicar).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(boton).toHaveFocus();
  });

  it('con texto visible, Esc cierra', async () => {
    render(<MenuAcciones etiqueta="Más" texto="Más" opciones={[{ texto: 'Historial', onSeleccionar: vi.fn() }]} />);
    await userEvent.click(screen.getByRole('button', { name: /Más/ }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('mantiene el menú dentro del viewport si el botón está al borde izquierdo en móvil', async () => {
    const anchoOriginal = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      render(<MenuAcciones etiqueta="Excel y ajustes" texto="Excel y ajustes" opciones={[{ texto: 'Importar', onSeleccionar: vi.fn() }]} />);
      const boton = screen.getByRole('button', { name: /Excel y ajustes/ });
      vi.spyOn(boton, 'getBoundingClientRect').mockReturnValue({
        top: 400,
        bottom: 444,
        left: 16,
        right: 160,
        width: 144,
        height: 44,
        x: 16,
        y: 400,
        toJSON: () => ({}),
      });
      await userEvent.click(boton);
      const menu = screen.getByRole('menu', { name: 'Excel y ajustes' });
      expect(parseFloat(menu.style.left)).toBeGreaterThanOrEqual(8);
      expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(390 - 200 - 8);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: anchoOriginal });
    }
  });
});

describe('Interruptor', () => {
  it('dice su estado y cambia', async () => {
    const onCambiar = vi.fn();
    render(<Interruptor etiqueta="Recargo Nocturno" activo onCambiar={onCambiar} />);
    const interruptor = screen.getByRole('switch', { name: 'Recargo Nocturno' });
    expect(interruptor).toHaveAttribute('aria-checked', 'true');
    expect(interruptor).toHaveTextContent('Activo');
    await userEvent.click(interruptor);
    expect(onCambiar).toHaveBeenCalledWith(false);
  });
});

describe('EstadoGuardado', () => {
  it('anuncia guardando, la hora del guardado y el error', () => {
    const { rerender } = render(<EstadoGuardado guardado={{ estado: 'guardando' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Guardando…');
    // 17:05 UTC del 02-12-2026 son las 14:05 en Santiago (UTC−3 en verano).
    rerender(<EstadoGuardado guardado={{ estado: 'guardado', en: new Date(Date.UTC(2026, 11, 2, 17, 5)) }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Guardado en el borrador 14:05');
    rerender(<EstadoGuardado guardado={{ estado: 'error', mensaje: 'No se pudo guardar.' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('No se pudo guardar.');
  });
});

describe('AvisoDesplegable', () => {
  it('muestra el resumen compacto y despliega el detalle al hacer clic', async () => {
    render(
      <AvisoDesplegable resumen="3 avisos · Ver" compactoEnEscritorio>
        <p>Detalle del aviso</p>
      </AvisoDesplegable>,
    );
    const detalles = screen.getByText('3 avisos · Ver').closest('details')!;
    expect(detalles).not.toHaveAttribute('open');
    await userEvent.click(screen.getByText('3 avisos · Ver'));
    expect(detalles).toHaveAttribute('open');
    expect(screen.getByText('Detalle del aviso')).toBeVisible();
  });
});
