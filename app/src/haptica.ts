/**
 * Retroalimentación háptica ligera para acciones críticas en móvil (cambio de turno, respuesta a viaje,
 * avance de etapas). Usa `navigator.vibrate` cuando el WebView o navegador lo permite.
 */
export function vibrar(duracionMs = 16): void {
  try {
    navigator.vibrate?.(duracionMs);
  } catch {
    // El entorno puede bloquear la vibración sin interacción o no soportarla.
  }
}
