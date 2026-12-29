import { getTripsBlockers } from "@/lib/server/compliance-data";
import { getDb } from "@/lib/server/db";

/**
 * «Problema para salir» (ADR-087): por qué un viaje no puede salir hoy; `null` si puede. Lo revisado al asignar se
 * repite al salir porque después puede vencer un documento, abrirse una orden de taller, cambiar el cliente o enlazarse
 * carga peligrosa. La usan la salida con señal, la sincronización de lo hecho sin señal y la app del conductor; las
 * filas son las de la tarjeta del viaje (`getTripsBlockers`). Sin "use server": el tenant llega de la sesión.
 */
export async function departureProblems(tenantId: string, tripIds: string[], now: Date = new Date()): Promise<Map<string, string>> {
  if (tripIds.length === 0) return new Map();
  const trips = await getDb().trip.findMany({
    where: { tenantId, id: { in: tripIds } },
    select: {
      id: true,
      status: true,
      driver: { select: { code: true } },
      vehicle: { select: { code: true, plate: true } },
      equipment: { select: { code: true, plate: true } },
      customerAccount: { select: { code: true, name: true } },
      serviceRequest: { select: { cargoDetails: true } },
    },
  });
  const blockers = await getTripsBlockers(tenantId, trips, now);
  const problems = new Map<string, string>();
  for (const [tripId, rows] of blockers) {
    const active = rows.filter((row) => !row.exempt).map((row) => row.text);
    if (active.length) problems.set(tripId, `No puede salir todavía. ${active.join("; ")}. Resuélvalo o avise a operaciones.`);
  }
  return problems;
}

export async function departureProblem(tenantId: string, tripId: string, now: Date = new Date()): Promise<string | null> {
  return (await departureProblems(tenantId, [tripId], now)).get(tripId) ?? null;
}
