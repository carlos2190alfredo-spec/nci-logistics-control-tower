import type { TripStatus } from "@/generated/prisma";

/**
 * Reglas puras del seguimiento para el cliente final (ADR-043). Sin acceso a base de datos ni a `process.env`:
 * las usan la acción que crea enlaces, la página pública `/seguimiento/[token]`, el envío de correos en hitos y
 * las pruebas.
 */

/** Vigencia de un enlace de seguimiento desde su creación. */
export const TRACKING_TTL_DAYS = 30;

/** Tope de enlaces vigentes por viaje (evita proliferar enlaces sin control). */
export const TRACKING_MAX_ACTIVE_LINKS_PER_TRIP = 5;

/** Un token opaco son 32 bytes en base64url (43 caracteres): lo demás ni se consulta en la base. */
export const TRACKING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,100}$/;

/** Estados que disparan un correo (si el enlace se creó con correo). El resto no envía nada. */
export const TRACKING_MILESTONES: Partial<Record<TripStatus, { headline: string; detail: string }>> = {
  DRIVER_CONFIRMED: {
    headline: "Su envío fue confirmado",
    detail: "Ya tiene conductor asignado y se prepara para salir.",
  },
  IN_TRANSIT: {
    headline: "Su envío va en ruta",
    detail: "La carga ya salió y se dirige a su destino.",
  },
  DELIVERED: {
    headline: "Su envío fue entregado",
    detail: "La entrega fue registrada. Si algo no coincide, comuníquese con la empresa de transporte.",
  },
};

export function isTrackingMilestone(status: TripStatus): boolean {
  return status in TRACKING_MILESTONES;
}

export type TrackingLinkState = "ACTIVE" | "EXPIRED" | "REVOKED";

/** Estado de un enlace. Revocado manda sobre vencido. */
export function trackingLinkState(
  link: { expiresAt: Date; revokedAt: Date | null },
  now: Date = new Date(),
): TrackingLinkState {
  if (link.revokedAt) return "REVOKED";
  if (link.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  return "ACTIVE";
}

export function trackingExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + TRACKING_TTL_DAYS * 24 * 60 * 60 * 1000);
}

const EMAIL_PATTERN = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/;

/** Correo del destinatario: obligatorio solo si se quiere enviar avisos; una sola dirección, sin separadores. */
export function normalizeRecipientEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value || value.length > 254) return null;
  return EMAIL_PATTERN.test(value) ? value : null;
}

export type PublicTimelineEntry = { label: string; at: Date };

/**
 * Línea de tiempo que ve quien abre el enlace: solo el estado y la hora. NUNCA notas libres, motivos internos,
 * conductor, placa ni posiciones: el visitante no está autenticado.
 */
export function publicTimeline(
  events: ReadonlyArray<{ fromStatus?: TripStatus | null; toStatus: TripStatus; createdAt: Date; visibleToCustomer: boolean }>,
  labelFor: (status: TripStatus) => string,
): PublicTimelineEntry[] {
  return events
    // Sin cambio de estado (reprogramación, reasignación) no hay un hito nuevo que contar.
    .filter((event) => event.visibleToCustomer && event.fromStatus !== event.toStatus)
    .map((event) => ({ label: labelFor(event.toStatus), at: event.createdAt }))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}
