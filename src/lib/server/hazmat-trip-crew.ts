import { hasActiveException } from "@/lib/compliance/exceptions";
import { DELIVERED_TRIP_STATUSES } from "@/lib/domain/resource-conflict";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { hazmatCrewMismatches, type HazmatCrew } from "@/lib/hazmat/resources";
import { getDb } from "@/lib/server/db";

/**
 * Por qué una orden no puede quedar enlazada (o aprobada) con ese viaje: ya tiene asignados otro conductor, cabezal o
 * cisterna. `null` si no hay problema: sin asignar, ya entregado o terminado, o con una excepción aprobada del viaje.
 * Sin "use server": el tenantId llega de la sesión.
 */
export async function hazmatTripCrewProblem(tenantId: string, tripId: string, order: HazmatCrew): Promise<string | null> {
  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId },
    select: {
      reference: true,
      status: true,
      driver: { select: { code: true } },
      vehicle: { select: { code: true, plate: true } },
      equipment: { select: { code: true, plate: true } },
    },
  });
  if (!trip || (!trip.driver && !trip.vehicle)) return null;
  if (TERMINAL_TRIP_STATUSES.includes(trip.status) || DELIVERED_TRIP_STATUSES.includes(trip.status)) return null;
  const differences = hazmatCrewMismatches(order, trip);
  if (differences.length === 0) return null;
  const exceptions = await db.complianceException.findMany({
    where: { tenantId, revokedAt: null, scope: "TRIP", targetKey: tripId },
    select: { gate: true, scope: true, targetKey: true, expiresAt: true, revokedAt: true },
  });
  if (hasActiveException(exceptions, "COMPLIANCE", { tripId, assetKeys: [] }, new Date())) return null;
  return `El viaje ${trip.reference} tiene asignados otros recursos que la orden: ${differences.join(", ")}. Cambie la asignación del viaje o corrija los códigos de la orden.`;
}
