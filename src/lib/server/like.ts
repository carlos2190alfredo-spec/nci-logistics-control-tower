/**
 * `contains` y la igualdad sin distinguir mayúsculas se traducen a `ILIKE`: sin escapar, `%` y `_` escritos por la
 * persona actúan como comodines.
 */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}
