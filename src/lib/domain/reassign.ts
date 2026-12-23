/**
 * Cambio de unidad o conductor con el viaje ya en ruta, y lo que el conductor anterior registró antes (ADR-072).
 * PURO: sin base de datos ni reloj propio.
 */
import type { TenantRole } from "@/generated/prisma";
import { EXECUTING_TRIP_STATUSES } from "@/lib/domain/resource-conflict";

/** En la calle: de «En camino al origen» a «Entrega en progreso», y «Entrega fallida». */
export const IN_ROUTE_REASSIGNABLE_STATUSES = EXECUTING_TRIP_STATUSES;

export const IN_ROUTE_REASSIGN_ROLES = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER"] as const satisfies readonly TenantRole[];

export const IN_ROUTE_REASSIGN_NOTE_PREFIX = "Cambio en ruta:";

/** El evento del cambio no es un paso del viaje: el estado es el mismo antes y después. */
export function isInRouteReassignEvent(event: { fromStatus?: string | null; toStatus: string; note?: string | null }) {
  return event.fromStatus === event.toStatus && event.note?.startsWith(IN_ROUTE_REASSIGN_NOTE_PREFIX) === true;
}

/** Plazo para que llegue lo que quedó en el teléfono del conductor anterior (fotos e incidentes). */
export const LATE_UPLOAD_WINDOW_MS = 72 * 60 * 60 * 1000;

/** Fotos tardías aceptadas como máximo por viaje y conductor anterior. */
export const LATE_PHOTO_LIMIT = 20;
export const LATE_INCIDENT_LIMIT = 20;

/** Marca de un incidente recibido tras el cambio: va en la descripción interna (sin columna nueva). */
export const LATE_INCIDENT_PREFIX = "[Subido tras el cambio] ";

/** Margen para la comprobación «no antes de tener el viaje»: relojes corregidos con segundos de error. */
const ASSIGNED_TOLERANCE_MS = 10 * 60 * 1000;

/** Una fila del historial de asignaciones: desde cuándo y quién (usuario del conductor, si tiene). */
export type AssignmentSpan = { createdAt: Date; driverUserId: string | null };

const byDate = (spans: readonly AssignmentSpan[]) => [...spans].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

/**
 * Desde cuándo y hasta cuándo dejó de ser el conductor. `null` si nunca lo fue o si lo sigue siendo.
 * `removedAt` es el momento de la primera asignación a otra persona después de la última suya.
 */
export function removalOf(spans: readonly AssignmentSpan[], userId: string): { assignedAt: Date; removedAt: Date } | null {
  const ordered = byDate(spans);
  let last = -1;
  ordered.forEach((span, index) => {
    if (span.driverUserId === userId) last = index;
  });
  if (last === -1 || last === ordered.length - 1) return null;
  let first = last;
  while (first > 0 && ordered[first - 1]!.driverUserId === userId) first -= 1;
  return { assignedAt: ordered[first]!.createdAt, removedAt: ordered[last + 1]!.createdAt };
}

/** Un archivo subido por alguien que ya no era el conductor en ese momento, pero lo había sido. */
export function wasUploadedAfterChange(spans: readonly AssignmentSpan[], upload: { uploadedById: string | null; createdAt: Date }): boolean {
  const { uploadedById, createdAt } = upload;
  if (!uploadedById) return false;
  const before = byDate(spans).filter((span) => span.createdAt.getTime() <= createdAt.getTime());
  const current = before.at(-1);
  if (!current || current.driverUserId === uploadedById) return false;
  return before.some((span) => span.driverUserId === uploadedById);
}

export type LateUploadVerdict =
  | { ok: true; capturedAt: Date }
  | { ok: false; reason: "window" | "clock_missing" | "after_change" | "before_assignment" };

/**
 * ¿Entra una foto o un incidente del conductor anterior? La hora la declara su teléfono: se corrige el desfase de su
 * reloj comparando «ahora» según el teléfono con la hora de llegada al servidor. Eso arregla un reloj mal puesto,
 * NO una hora falsificada a propósito: por eso las aceptadas quedan marcadas para que operaciones las revise.
 */
export function judgeLateUpload(input: {
  assignedAt: Date;
  removedAt: Date;
  /** Hora de la captura según el teléfono (ms). */
  capturedAtDevice: number;
  /** «Ahora» según el teléfono al enviar (ms). */
  deviceNow: number;
  receivedAt: Date;
}): LateUploadVerdict {
  const { assignedAt, removedAt, capturedAtDevice, deviceNow, receivedAt } = input;
  if (receivedAt.getTime() - removedAt.getTime() > LATE_UPLOAD_WINDOW_MS) return { ok: false, reason: "window" };
  if (!Number.isFinite(capturedAtDevice) || !Number.isFinite(deviceNow) || capturedAtDevice > deviceNow) {
    return { ok: false, reason: "clock_missing" };
  }
  const corrected = capturedAtDevice + (receivedAt.getTime() - deviceNow);
  if (corrected >= removedAt.getTime()) return { ok: false, reason: "after_change" };
  if (corrected < assignedAt.getTime() - ASSIGNED_TOLERANCE_MS) return { ok: false, reason: "before_assignment" };
  return { ok: true, capturedAt: new Date(corrected) };
}
