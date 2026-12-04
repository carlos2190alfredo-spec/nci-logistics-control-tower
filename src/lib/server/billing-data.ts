import { getDb } from "@/lib/server/db";
import { buildBillingBoard, type BillingRate, type BillingTrip } from "@/lib/finance/billing";

export type BillingTripRow = BillingTrip & {
  customerName: string;
  serviceName: string;
  origin: string;
  destination: string;
};

/** Tope de viajes cerrados que se evalúan a la vez (los más recientes): acota la consulta. */
const MAX_CLOSED_TRIPS = 500;

/** Tarifas del tenant con nombres para mostrar. Siempre acotado por `tenantId` (de la sesión). */
export async function getRateCards(tenantId: string) {
  return getDb().rateCard.findMany({
    where: { tenantId },
    include: { customerAccount: { select: { name: true } }, serviceType: { select: { name: true } } },
    orderBy: [{ customerAccount: { name: "asc" } }, { serviceType: { name: "asc" } }],
  });
}

/**
 * Tablero «Listo para facturar»: viajes CLOSED del tenant, clasificados con la lógica pura de
 * `buildBillingBoard` (listos, sin tarifa, ya facturados). La fecha de cierre sale del evento
 * CLOSED más reciente del viaje; si no existe, de `updatedAt`.
 */
export async function getBillingBoard(tenantId: string) {
  const db = getDb();
  const [closed, rates, marks] = await Promise.all([
    db.trip.findMany({
      where: { tenantId, status: "CLOSED" },
      select: {
        id: true,
        reference: true,
        status: true,
        origin: true,
        destination: true,
        customerAccountId: true,
        serviceTypeId: true,
        updatedAt: true,
        customerAccount: { select: { name: true } },
        serviceType: { select: { name: true } },
        events: { where: { toStatus: "CLOSED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: MAX_CLOSED_TRIPS,
    }),
    db.rateCard.findMany({
      where: { tenantId },
      select: { customerAccountId: true, serviceTypeId: true, amountMinor: true, currency: true, active: true },
    }),
    db.tripBillingMark.findMany({ where: { tenantId }, select: { tripId: true } }),
  ]);

  const trips: BillingTripRow[] = closed.map((trip) => ({
    id: trip.id,
    reference: trip.reference,
    status: trip.status,
    customerAccountId: trip.customerAccountId,
    serviceTypeId: trip.serviceTypeId,
    closedAt: trip.events[0]?.createdAt ?? trip.updatedAt,
    customerName: trip.customerAccount.name,
    serviceName: trip.serviceType.name,
    origin: trip.origin,
    destination: trip.destination,
  }));
  const board = buildBillingBoard(trips, rates as BillingRate[], new Set(marks.map((mark) => mark.tripId)));
  return { ...board, truncated: closed.length >= MAX_CLOSED_TRIPS };
}
