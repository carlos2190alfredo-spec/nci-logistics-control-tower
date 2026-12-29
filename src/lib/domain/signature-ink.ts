/**
 * Cuándo un recuadro tiene una firma (COD-04). PURO: lo usan el servidor (que decide) y el teléfono, que avisa antes de
 * guardar una entrega sin señal que después sería rechazada.
 */
export const SIGNATURE_MAX_BYTES = 400_000;
export const SIGNATURE_MAX_PIXELS = 1_000_000;
/** Píxeles claramente oscuros (trazo del lápiz #10233b) a partir de los cuales hay firma. Un toque corto ya los supera. */
export const SIGNATURE_MIN_INK_PIXELS = 40;
export const DARK_THRESHOLD = 110;

/** Cuenta píxeles oscuros de un buffer en escala de grises (1 canal). Pura, para probarla sin sharp. */
export function countInkPixels(
  gray: Uint8Array,
  threshold = DARK_THRESHOLD,
): number {
  let count = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i] < threshold) count++;
  return count;
}
