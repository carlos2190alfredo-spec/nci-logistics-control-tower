import type { TripStatus } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";

export type TripPositionRow = {
  id: string;
  toStatus: TripStatus;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  capturedAt: Date;
};

const POSITIONS_PER_TRIP = 5;

/**
 * Últimas posiciones guardadas por viaje, para el mando operativo (ADR-044). Siempre acotado por el tenant de
 * la sesión. Quien llama debe haber comprobado el permiso `tenant.driverPosition.view` y el módulo encendido.
 */
export async function getTripPositions(tenantId: string, tripIds: string[]): Promise<Map<string, TripPositionRow[]>> {
  const byTrip = new Map<string, TripPositionRow[]>();
  if (tripIds.length === 0) return byTrip;
  const rows = await getDb().tripStatusPosition.findMany({
    where: { tenantId, tripId: { in: tripIds } },
    select: { id: true, tripId: true, toStatus: true, latitude: true, longitude: true, accuracyM: true, capturedAt: true },
    orderBy: { capturedAt: "desc" },
  });
  for (const { tripId, ...row } of rows) {
    const list = byTrip.get(tripId) ?? [];
    if (list.length < POSITIONS_PER_TRIP) list.push(row);
    byTrip.set(tripId, list);
  }
  return byTrip;
}
