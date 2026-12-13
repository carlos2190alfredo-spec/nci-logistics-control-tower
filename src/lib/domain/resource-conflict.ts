/**
 * ¿Un viaje deja ocupado el conductor, vehículo o equipo de otro? (ADR-035 ampliado por ADR-064). PURO.
 */
import type { TripStatus } from "@/generated/prisma";

/** Separación mínima entre las horas programadas de dos viajes con un recurso en común. */
export const ASSIGNMENT_CONFLICT_WINDOW_MS = 6 * 60 * 60 * 1000;

/** El recurso está en la calle con ese viaje. */
export const EXECUTING_TRIP_STATUSES: readonly TripStatus[] = [
  "EN_ROUTE_TO_ORIGIN",
  "ARRIVED_AT_ORIGIN",
  "WAITING_AT_ORIGIN",
  "LOADING_OR_PICKUP",
  "IN_TRANSIT",
  "ARRIVED_AT_DESTINATION",
  "DELIVERY_IN_PROGRESS",
  "DELIVERY_FAILED",
];

/** El trabajo físico ya terminó: la duración prevista deja de contar. */
export const DELIVERED_TRIP_STATUSES: readonly TripStatus[] = [
  "DELIVERED",
  "EVIDENCE_PENDING",
  "EVIDENCE_SUBMITTED",
  "EVIDENCE_APPROVED",
];

export type OtherTrip = { scheduledAt: Date; expectedDuration: number; status: TripStatus };

export function resourceConflict(next: { start: Date; durationSeconds: number }, other: OtherTrip, now: Date): boolean {
  const start = next.start.getTime();
  const otherStart = other.scheduledAt.getTime();
  if (Math.abs(start - otherStart) <= ASSIGNMENT_CONFLICT_WINDOW_MS) return true;
  if (DELIVERED_TRIP_STATUSES.includes(other.status)) return false;
  const overlaps =
    start < otherStart + other.expectedDuration * 1000 && start + next.durationSeconds * 1000 > otherStart;
  if (overlaps) return true;
  // En curso y sin hora de fin conocida: ocupa lo que arranque en las próximas 6 horas.
  return (
    EXECUTING_TRIP_STATUSES.includes(other.status) &&
    start >= otherStart &&
    start <= now.getTime() + ASSIGNMENT_CONFLICT_WINDOW_MS
  );
}
