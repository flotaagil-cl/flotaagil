/** CC-28 (HU-85, DC-103): el precio para el pasajero, en cada uno de sus tipos. */

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PrecioDelPasajero, type PrecioPasajero } from './PrecioPasajero';

const TOTAL: PrecioPasajero = {
  tipo: 'TOTAL',
  total: 23000,
  tarifa: null,
  nombre: 'Precio fijo',
  lineas: [
    { concepto: 'Precio fijo', monto: 20000 },
    { concepto: 'Retiro en aeropuerto', monto: 3000 },
  ],
  nota: '',
};

describe('PrecioDelPasajero', () => {
  it('sin precio (la empresa no lo muestra) no dibuja nada', () => {
    const { container } = render(<PrecioDelPasajero precio={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('total fijo con su desglose', () => {
    render(<PrecioDelPasajero precio={TOTAL} />);
    expect(screen.getByRole('region', { name: 'Total a pagar' })).toBeInTheDocument();
    expect(screen.getByText('$23.000')).toBeInTheDocument();
    expect(screen.getByText('Retiro en aeropuerto')).toBeInTheDocument();
  });

  it('compacto y por vehículo, sin desglose', () => {
    render(<PrecioDelPasajero precio={TOTAL} compacto porVehiculo />);
    expect(screen.getByText('por vehículo')).toBeInTheDocument();
    expect(screen.queryByText('Retiro en aeropuerto')).not.toBeInTheDocument();
  });

  it('estimado con la tarifa (km del GPS): nunca como definitivo', () => {
    render(
      <PrecioDelPasajero
        precio={{ tipo: 'ESTIMADO', total: null, tarifa: '$1.500 + $700 por km', nombre: 'Regla general', lineas: [], nota: 'El monto final se calcula al terminar el viaje.' }}
      />,
    );
    expect(screen.getByRole('region', { name: 'Precio estimado' })).toBeInTheDocument();
    expect(screen.getByText('$1.500 + $700 por km')).toBeInTheDocument();
    expect(screen.getByText(/se calcula al terminar/)).toBeInTheDocument();
  });

  it('por confirmar, sin monto', () => {
    render(<PrecioDelPasajero precio={{ tipo: 'POR_CONFIRMAR', total: null, tarifa: null, nombre: '', lineas: [], nota: 'Te informaremos el monto.' }} />);
    expect(screen.getByRole('region', { name: 'Precio por confirmar' })).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });
});
