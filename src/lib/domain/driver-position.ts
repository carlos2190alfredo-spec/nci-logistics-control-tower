/**
 * Reglas puras de la posición del conductor al cambiar de estado (ADR-044). Sin base de datos ni `process.env`.
 *
 * Principios (Ley 81 de 2019, protección de datos personales): consentimiento explícito y revocable, una sola
 * lectura puntual por cambio de estado (nunca seguimiento continuo), minimización (5 decimales ≈ 1 m, sin
 * velocidad ni rumbo) y plazo de retención acotado. El TEXTO del consentimiento es un borrador: debe revisarlo
 * un profesional legal antes de activar el módulo en una empresa real.
 */

/** Cuánto se conserva una lectura de posición. */
export const POSITION_RETENTION_DAYS = 90;

/** Versión del texto que el conductor aceptó. Si el texto cambia, sube la versión y se pide aceptar de nuevo. */
export const LOCATION_CONSENT_VERSION = "2026-12-v1";

export const LOCATION_CONSENT_TITLE = "Registrar mi posición al cambiar un viaje de estado";

/** BORRADOR pendiente de revisión legal. */
export const LOCATION_CONSENT_PARAGRAPHS: readonly string[] = [
  "Si acepta, la aplicación pedirá a su teléfono su ubicación una sola vez cada vez que usted cambie un viaje de estado (por ejemplo, «En ruta» o «Entregado»). No hay seguimiento continuo ni en segundo plano.",
  "Se guardan la latitud, la longitud, la precisión y la hora de esa lectura, junto con el viaje y el estado. Solo las personas de operaciones de su empresa pueden verla. Nunca se muestra a los clientes.",
  `La lectura se usa para comprobar dónde ocurrió cada cambio de estado y resolver reclamos. Se borra automáticamente a los ${POSITION_RETENTION_DAYS} días.`,
  "Aceptar es voluntario. Si no acepta o retira su consentimiento, puede trabajar igual: los viajes se actualizan sin guardar su posición. Al retirarlo se borran las posiciones que ya se guardaron de su cuenta.",
];

export const POSITION_MAX_AGE_BEFORE_QUEUE_MS = 10 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 60 * 1000;
/** Antiguedad maxima de una lectura respecto al reloj del servidor (cubre una cola offline de un turno). */
const POSITION_MAX_AGE_ON_SERVER_MS = 24 * 60 * 60 * 1000;

export type PositionInput = {
  latitude: number;
  longitude: number;
  accuracyM?: number | undefined;
  capturedAt: string;
};

export type NormalizedPosition = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  capturedAt: Date;
};

function round5(value: number): number {
  return Math.round(value * 1e5) / 1e5;
}

/**
 * Valida y normaliza una lectura. Devuelve `null` si no es utilizable: en ese caso el cambio de estado
 * IGUAL se aplica (la posición nunca bloquea la operación), solo que sin guardar posición.
 *
 * - Coordenadas finitas y dentro de rango; la precisión, si viene, entre 0 y 100 km.
 * - La hora de la lectura no puede estar en el futuro (±1 min) ni ser anterior en más de 10 min a la hora en
 *   que el conductor puso la acción en cola: una lectura vieja no describe dónde ocurrió el cambio.
 */
export function normalizePosition(
  input: PositionInput | null | undefined,
  context: { clientQueuedAt: Date; now?: Date },
): NormalizedPosition | null {
  if (!input) return null;
  const { latitude, longitude, accuracyM } = input;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  if (accuracyM !== undefined && (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 100_000)) return null;

  const capturedAt = new Date(input.capturedAt);
  if (Number.isNaN(capturedAt.getTime())) return null;
  const now = context.now ?? new Date();
  if (capturedAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) return null;
  // La hora de la cola la pone el telefono: ademas se acota contra el reloj del servidor para que una lectura
  // no pueda ser mas antigua que lo que cubre una cola offline razonable.
  if (capturedAt.getTime() < now.getTime() - POSITION_MAX_AGE_ON_SERVER_MS) return null;
  const queued = context.clientQueuedAt.getTime();
  if (capturedAt.getTime() < queued - POSITION_MAX_AGE_BEFORE_QUEUE_MS) return null;
  if (capturedAt.getTime() > queued + FUTURE_TOLERANCE_MS) return null;

  return {
    latitude: round5(latitude),
    longitude: round5(longitude),
    accuracyM: accuracyM === undefined ? null : Math.round(accuracyM),
    capturedAt,
  };
}

export function positionRetentionCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - POSITION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** ¿El consentimiento guardado vale hoy? Debe existir, no estar retirado y ser de la versión vigente del texto. */
export function hasActiveConsent(
  consent: { textVersion: string; revokedAt: Date | null } | null | undefined,
): boolean {
  return Boolean(consent && !consent.revokedAt && consent.textVersion === LOCATION_CONSENT_VERSION);
}
