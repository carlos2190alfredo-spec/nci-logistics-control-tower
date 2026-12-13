/**
 * Reprogramar un viaje (COD-12, ADR-065). PURO: sin base de datos.
 * Solo cambia la fecha: el estado, el conductor y la unidad se conservan.
 */
import type { TenantRole, TripStatus } from "@/generated/prisma";

export const RESCHEDULE_ROLES = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER"] as const satisfies readonly TenantRole[];

/** Antes de salir al origen, o después de una entrega fallida. */
export const RESCHEDULABLE_TRIP_STATUSES: readonly TripStatus[] = [
  "REQUESTED",
  "UNDER_REVIEW",
  "INFORMATION_REQUIRED",
  "CONFIRMED",
  "SCHEDULED",
  "ASSIGNED",
  "DRIVER_CONFIRMED",
  "DELIVERY_FAILED",
];

export const RESCHEDULE_NOTE_PREFIX = "Servicio reprogramado para el";

/** El evento de una reprogramación no cambia el estado del viaje: no es un hito nuevo. */
export function isRescheduleEvent(event: { fromStatus?: TripStatus | null; toStatus: TripStatus; note?: string | null }) {
  return event.fromStatus === event.toStatus && event.note?.startsWith(RESCHEDULE_NOTE_PREFIX) === true;
}
