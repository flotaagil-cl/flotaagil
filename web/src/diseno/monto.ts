const numero = new Intl.NumberFormat('es-CL');

/** «$23.000» para un entero; vacío para null (CampoMonto y los textos de Tarifas). */
export function textoMonto(valor: number | null | undefined): string {
  return valor === null || valor === undefined ? '' : `$${numero.format(valor)}`;
}

/** «+$2.000» o «−$2.000»: diferencias con signo. */
export function montoConSigno(valor: number): string {
  return `${valor > 0 ? '+' : valor < 0 ? '−' : ''}${textoMonto(Math.abs(valor))}`;
}
