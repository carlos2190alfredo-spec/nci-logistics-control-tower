/** Duración estimada de un viaje: se escribe en horas y se guarda en segundos (`trips.expected_duration`). PURO. */
export const TRIP_DURATION_HOURS = { min: 0.25, max: 720 } as const;

export const TRIP_DURATION_ERROR = "Escriba la duración estimada en horas, entre 0,25 y 720 (por ejemplo 2,5).";

/** Sirve para detectar choques de agenda; sin dato se usa el valor de la columna (1 h). */
export const TRIP_DURATION_HELP = "Sirve para detectar choques de agenda.";

/** Segundos, o `null` si el texto no es una duración válida. Acepta coma o punto decimal. */
export function durationSecondsFromHours(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,3}(?:[.,]\d{1,4})?$/.test(value)) return null;
  const hours = Number(value.replace(",", "."));
  if (hours < TRIP_DURATION_HOURS.min || hours > TRIP_DURATION_HOURS.max) return null;
  return Math.round(hours * 3600);
}

export function durationHoursValue(seconds: number): string {
  return String(Math.round((seconds / 3600) * 100) / 100);
}
