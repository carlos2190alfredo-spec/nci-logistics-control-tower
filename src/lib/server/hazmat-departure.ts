import { getDb } from "@/lib/server/db";
import { hazmatTripCrewProblem } from "@/lib/server/hazmat-trip-crew";

/**
 * Por qué un viaje no puede salir por su carga peligrosa; `null` si puede. Es la misma regla de la asignación, repetida
 * al salir porque una orden puede enlazarse o cambiar después de asignar (ADR-087):
 * - una orden sin aprobar frena siempre, sin excepción posible;
 * - una aprobada con otro conductor, cabezal o cisterna frena salvo excepción aprobada del viaje.
 * La usan la salida con señal y la sincronización de lo hecho sin señal. Sin "use server": el tenant llega de la sesión.
 */
export async function hazmatDepartureProblem(tenantId: string, tripId: string): Promise<string | null> {
  const orders = await getDb().hazmatShipment.findMany({
    where: { tenantId, tripId, status: { notIn: ["CANCELADA", "EXPEDIENTE_CERRADO"] } },
    select: { reference: true, approvedAt: true, driverCode: true, vehicleCode: true, tankCode: true },
    orderBy: { reference: "asc" },
  });
  const pending = orders.filter((order) => !order.approvedAt);
  if (pending.length > 0) {
    const references = pending.map((order) => order.reference).join(", ");
    return `Carga peligrosa sin aprobar en este viaje: ${references}. No puede salir hasta que se apruebe la orden.`;
  }
  for (const order of orders) {
    const problem = await hazmatTripCrewProblem(tenantId, tripId, order);
    if (problem) return `No puede salir. Orden ${order.reference}: ${problem} O registre una excepción aprobada del viaje.`;
  }
  return null;
}
