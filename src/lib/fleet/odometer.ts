/**
 * Validación de kilómetros (ADR-053). PURA: vive fuera de los archivos «use server» para poder probarse.
 * Un km válido es un entero de 0 a 9 999 999 (cabe holgado en la columna entera). Decimales, negativos, notación
 * científica o texto se rechazan en lugar de guardarse mal o reventar el guardado.
 */
export const MAX_ODOMETER_KM = 9_999_999;
export const KM_MESSAGE = "Escriba los km como número entero, de 0 a 9 999 999.";

/** Devuelve el km como número, o null si está vacío o no es válido. */
export function parseKm(value?: string | null): number | null {
  if (!value) return null;
  const text = value.trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const km = Number(text);
  return km <= MAX_ODOMETER_KM ? km : null;
}
