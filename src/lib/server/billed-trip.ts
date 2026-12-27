import type { Prisma } from "@/generated/prisma";

export const BILLED_TRIP_MESSAGE =
  "Este viaje está marcado como facturado y su monto quedó congelado. Para cambiar lo que se cobra, anule primero la marca en «Tarifas y facturación» y vuelva a marcarlo.";

/** Bloquea la fila del viaje hasta el final de la transacción y dice si ya está marcado como facturado. */
export async function lockBilledTrip(tx: Prisma.TransactionClient, tenantId: string, tripId: string): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM trips WHERE id = ${tripId}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  return (await tx.tripBillingMark.count({ where: { tenantId, tripId } })) > 0;
}
