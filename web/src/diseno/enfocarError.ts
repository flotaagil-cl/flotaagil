/** Lleva el foco y el desplazamiento al primer campo con error de validación tras pintar el DOM. */
export function enfocarPrimerError(formulario: HTMLFormElement | null): void {
  if (!formulario) return;
  requestAnimationFrame(() => {
    if (!formulario.isConnected) return;
    const primero =
      formulario.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      formulario.querySelector<HTMLElement>('[role="alert"]');
    if (!primero) return;
    primero.focus({ preventScroll: true });
    if (typeof primero.scrollIntoView === 'function') {
      primero.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}
