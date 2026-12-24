/**
 * Reglas puras de la ubicación en vivo del conductor (ADR-073). Sin base de datos ni `process.env`.
 *
 * Es otra cosa que la lectura puntual al cambiar de estado (ADR-044): tiene su propio módulo, su propio
 * consentimiento y su propia caducidad. Solo hay datos mientras el conductor tiene un viaje en curso.
 * El TEXTO del consentimiento es un borrador: el módulo no se puede encender hasta que alguien con
 * criterio legal apruebe ESTA versión y el despliegue la declare (`LIVE_LOCATION_LEGAL_REVIEW`).
 */

import type { TripStatus } from "@/generated/prisma";

/** Sube la versión si cambia el texto: se vuelve a pedir el consentimiento y la revisión legal. */
export const LIVE_LOCATION_CONSENT_VERSION = "2026-12-live-v1";

/** Cuánto se conserva cada punto desde que se tomó. */
export const LIVE_LOCATION_RETENTION_DAYS = 7;

/** A partir de esta antigüedad la pantalla de operaciones la marca como desactualizada. */
export const LIVE_LOCATION_STALE_AFTER_MS = 5 * 60 * 1000;

/** El servidor no guarda dos puntos del mismo viaje más juntos que esto. */
export const LIVE_LOCATION_MIN_SPACING_MS = 30 * 1000;

/** La app abierta envía como mucho uno por minuto, o antes si el camión avanzó esta distancia. */
export const LIVE_LOCATION_SEND_INTERVAL_MS = 60 * 1000;
export const LIVE_LOCATION_SEND_DISTANCE_M = 200;

/** Estados en los que hay un viaje en curso: de «en camino» a la entrega. Una entrega fallida detiene el envío. */
export const LIVE_LOCATION_ACTIVE_STATUSES: readonly TripStatus[] = [
  "EN_ROUTE_TO_ORIGIN",
  "ARRIVED_AT_ORIGIN",
  "WAITING_AT_ORIGIN",
  "LOADING_OR_PICKUP",
  "IN_TRANSIT",
  "ARRIVED_AT_DESTINATION",
  "DELIVERY_IN_PROGRESS",
];

export const LIVE_LOCATION_CONSENT_TITLE = "Compartir mi ubicación durante un viaje";

/** BORRADOR pendiente de revisión legal. */
export const LIVE_LOCATION_CONSENT_PARAGRAPHS: readonly string[] = [
  "Si acepta, su teléfono enviará su ubicación mientras usted tenga un viaje en curso: desde «En camino a la recogida» hasta la entrega. Si la entrega falla, se deja de guardar. Fuera de un viaje en curso no se guarda nada y puede pausarlo cuando quiera.",
  "Se envía mientras esta pantalla está abierta. Si además instala la aplicación Traccar Client con el código que le damos aquí, también se envía con el teléfono bloqueado o usando otra aplicación, hasta que usted la apague.",
  "Se guardan la latitud, la longitud, la precisión y la hora de cada punto, junto con el viaje. Solo el propietario, los administradores y el gerente de operaciones de su empresa pueden verlo. Nunca se muestra a los clientes. Si alguno de ellos abre un punto en un mapa externo (OpenStreetMap), ese punto se envía a ese servicio.",
  `Cada punto se borra automáticamente antes de cumplir ${LIVE_LOCATION_RETENTION_DAYS} días; las copias de seguridad pueden conservarlo más tiempo. Los datos se alojan en servidores que pueden estar fuera de Panamá.`,
  "Aceptar es voluntario. Si no acepta o retira su consentimiento, puede trabajar igual. Puede retirarlo cuando quiera: se borran las posiciones guardadas de su cuenta y se anula el código de su teléfono. El código también se anula si cierra sesión o cambia su contraseña.",
];

export function isLiveLocationLegallyApproved(declaredVersion: string | undefined): boolean {
  return declaredVersion === LIVE_LOCATION_CONSENT_VERSION;
}

export function hasActiveLiveConsent(
  consent: { textVersion: string; revokedAt: Date | null } | null | undefined,
): boolean {
  return Boolean(consent && !consent.revokedAt && consent.textVersion === LIVE_LOCATION_CONSENT_VERSION);
}

export type LivePointInput = {
  latitude: number;
  longitude: number;
  accuracyM?: number | null | undefined;
  capturedAt: Date;
};

export type LivePoint = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  capturedAt: Date;
};

const FUTURE_TOLERANCE_MS = 60 * 1000;
/** Traccar Client guarda en el teléfono lo que no pudo enviar: se admite hasta un día de atraso. */
const MAX_POINT_AGE_MS = 24 * 60 * 60 * 1000;

const round5 = (value: number) => Math.round(value * 1e5) / 1e5;

/** Valida y minimiza un punto (5 decimales ≈ 1 m, sin velocidad ni rumbo). `null` si no es utilizable. */
export function normalizeLivePoint(input: LivePointInput, now: Date = new Date()): LivePoint | null {
  const { latitude, longitude, capturedAt } = input;
  const accuracyM = input.accuracyM ?? null;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  if (accuracyM !== null && (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 100_000)) return null;
  const at = capturedAt.getTime();
  if (Number.isNaN(at) || at > now.getTime() + FUTURE_TOLERANCE_MS || at < now.getTime() - MAX_POINT_AGE_MS) return null;
  return {
    latitude: round5(latitude),
    longitude: round5(longitude),
    accuracyM: accuracyM === null ? null : Math.round(accuracyM),
    capturedAt,
  };
}

/**
 * Lee el envío de Traccar Client: formulario `id`, `lat`, `lon`, `timestamp` (segundos) y `accuracy`.
 * `null` si no trae código; con código pero sin un punto legible, `point: null`.
 */
export function parseDeviceReport(params: URLSearchParams): { code: string; point: LivePointInput | null } | null {
  const code = params.get("id")?.trim();
  if (!code) return null;
  const number = (name: string) => {
    const raw = params.get(name)?.trim();
    return raw ? Number(raw) : null;
  };
  const latitude = number("lat");
  const longitude = number("lon");
  const seconds = number("timestamp");
  const complete = [latitude, longitude, seconds].every((value) => value !== null && Number.isFinite(value));
  if (!complete) return { code, point: null };
  return {
    code,
    point: {
      latitude: latitude!,
      longitude: longitude!,
      accuracyM: number("accuracy"),
      capturedAt: new Date(seconds! * 1000),
    },
  };
}

function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

type SentPoint = { latitude: number; longitude: number; atMs: number };

/** ¿La app abierta debe mandar este punto, dado el último que mandó? */
export function shouldSendPoint(last: SentPoint | null, next: SentPoint): boolean {
  if (!last) return true;
  const elapsed = next.atMs - last.atMs;
  if (elapsed >= LIVE_LOCATION_SEND_INTERVAL_MS) return true;
  // El servidor no guarda nada más junto que el espaciado mínimo: tampoco se envía.
  return elapsed >= LIVE_LOCATION_MIN_SPACING_MS && distanceMeters(last, next) >= LIVE_LOCATION_SEND_DISTANCE_M;
}

export function liveLocationRetentionCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - LIVE_LOCATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** El mantenimiento corre una vez al día: borra con un día de margen para que nada llegue a pasar del plazo. */
export function liveLocationPurgeCutoff(now: Date = new Date()): Date {
  return new Date(liveLocationRetentionCutoff(now).getTime() + 24 * 60 * 60 * 1000);
}

/** «hace 7 min»: la pantalla dice de cuándo es el dato, nunca lo presenta como actual. */
export function formatPositionAge(capturedAt: Date, now: Date = new Date()): string {
  const minutes = Math.floor(Math.max(0, now.getTime() - capturedAt.getTime()) / 60_000);
  if (minutes < 1) return "hace menos de 1 min";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `hace ${hours} h`;
  return `hace ${Math.floor(hours / 24)} días`;
}
