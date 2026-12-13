import type { Prisma } from "@/generated/prisma";
import {
  ASSIGNMENT_CONFLICT_WINDOW_MS,
  DELIVERED_TRIP_STATUSES,
  resourceConflict,
} from "@/lib/domain/resource-conflict";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";

/**
 * Primer viaje que deja ocupado alguno de los recursos a la hora pedida (ADR-064), dicho en palabras.
 * La usan la asignación y la reprogramación, siempre dentro de una transacción con las filas bloqueadas.
 * Sin "use server".
 */
export async function findResourceConflict(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    tripId: string;
    vehicle: { id: string; code: string } | null;
    equipment: { id: string; code: string } | null;
    driver: { id: string; code: string } | null;
    requested: { start: Date; durationSeconds: number };
    now: Date;
  },
): Promise<{ reference: string; resource: string } | null> {
  const { vehicle, equipment, driver, requested } = input;
  const resources = [
    ...(vehicle ? [{ vehicleId: vehicle.id }] : []),
    ...(equipment ? [{ equipmentId: equipment.id }] : []),
    ...(driver ? [{ driverId: driver.id }] : []),
  ];
  if (resources.length === 0) return null;

  const start = requested.start.getTime();
  const windowStart = new Date(start - ASSIGNMENT_CONFLICT_WINDOW_MS);
  const windowEnd = new Date(start + Math.max(ASSIGNMENT_CONFLICT_WINDOW_MS, requested.durationSeconds * 1000));
  // Candidatos: los cercanos en hora y los anteriores que aún no han entregado; la regla decide.
  const candidates = await tx.trip.findMany({
    where: {
      tenantId: input.tenantId,
      id: { not: input.tripId },
      status: { notIn: [...TERMINAL_TRIP_STATUSES] },
      scheduledAt: { lte: windowEnd },
      AND: [
        { OR: resources },
        { OR: [{ scheduledAt: { gte: windowStart } }, { status: { notIn: [...DELIVERED_TRIP_STATUSES] } }] },
      ],
    },
    orderBy: { scheduledAt: "desc" },
    select: {
      reference: true,
      vehicleId: true,
      equipmentId: true,
      driverId: true,
      scheduledAt: true,
      expectedDuration: true,
      status: true,
    },
  });
  const conflict = candidates.find((other) => resourceConflict(requested, other, input.now));
  if (!conflict) return null;
  const resource =
    driver && conflict.driverId === driver.id
      ? `el conductor ${driver.code}`
      : vehicle && conflict.vehicleId === vehicle.id
        ? `el vehículo ${vehicle.code}`
        : `el equipo ${equipment?.code ?? ""}`.trim();
  return { reference: conflict.reference, resource };
}
