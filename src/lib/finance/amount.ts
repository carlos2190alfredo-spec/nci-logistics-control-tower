/**
 * Montos capturados en formularios (FIN-01): positivos o cero, con hasta 2 decimales y dentro de `Decimal(14,2)`.
 * No redondea: lo que no cabe exacto se rechaza. Devuelve el texto para guardarlo sin pasar por coma flotante.
 */
export const AMOUNT_MESSAGE =
  "Use un monto con hasta 2 decimales, p. ej. 45.75.";

export function parseAmount(input: string | null | undefined): string | null {
  const value = input?.trim() ?? "";
  return /^\d{1,12}(\.\d{1,2})?$/.test(value) ? value : null;
}
