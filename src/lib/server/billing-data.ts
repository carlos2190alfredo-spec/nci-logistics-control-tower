import { getDb } from "@/lib/server/db";
import { buildBillingBoard, type BillingRate, type BillingTrip } from "@/lib/finance/billing";

export type BillingTripRow = BillingTrip & {
  customerName: string;
  serviceName: string;
  origin: string;
  destination: string;
};

/** Filas de «Listos para facturar» por página. */
export const BILLING_PAGE_SIZE = 50;
/** Tope del CSV (se arma en memoria): si hay más pendientes se rechaza en lugar de entregar una parte (ADR-063). */
export const MAX_BILLING_EXPORT = 10_000;
/** Viajes sin tarifa que se nombran en pantalla; el total se declara aparte. */
const MAX_MISSING_LISTED = 100;

/** Tarifas del tenant con nombres para mostrar. Siempre acotado por `tenantId` (de la sesión). */
export async function getRateCards(tenantId: string) {
  return getDb().rateCard.findMany({
    where: { tenantId },
    include: { customerAccount: { select: { name: true } }, serviceType: { select: { name: true } } },
    orderBy: [{ customerAccount: { name: "asc" } }, { serviceType: { name: "asc" } }],
  });
}

/**
 * Tablero «Listo para facturar»: viajes CLOSED del tenant SIN marca de facturado, filtrados en la consulta y
 * paginados del más antiguo al más reciente (ADR-063): los ya facturados no ocupan sitio y ningún viaje pendiente
 * queda oculto. Los totales se calculan sobre TODOS los pendientes, no sobre la página. La fecha de cierre sale del
 * evento CLOSED más reciente del viaje; si no existe, de `updatedAt`.
 */
export async function getBillingBoard(tenantId: string, options: { page?: number; pageSize?: number } = {}) {
  const db = getDb();
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? BILLING_PAGE_SIZE));
  const pending = { tenantId, status: "CLOSED" as const, billingMark: { is: null } };
  const [rates, groups, billedCount] = await Promise.all([
    db.rateCard.findMany({
      where: { tenantId },
      select: { customerAccountId: true, serviceTypeId: true, amountMinor: true, currency: true, active: true },
    }),
    db.trip.groupBy({ by: ["customerAccountId", "serviceTypeId"], where: pending, _count: { _all: true } }),
    db.tripBillingMark.count({ where: { tenantId, trip: { status: "CLOSED" } } }),
  ]);

  const rateByPair = new Map(rates.filter((rate) => rate.active).map((rate) => [`${rate.customerAccountId}:${rate.serviceTypeId}`, rate]));
  let readyCount = 0;
  let readyTotalMinor = 0;
  let missingCount = 0;
  for (const group of groups) {
    const rate = rateByPair.get(`${group.customerAccountId}:${group.serviceTypeId}`);
    if (rate) {
      readyCount += group._count._all;
      readyTotalMinor += rate.amountMinor * group._count._all;
    } else missingCount += group._count._all;
  }

  const pageCount = Math.max(1, Math.ceil(readyCount / pageSize));
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1)), pageCount);
  const pairs = [...rateByPair.values()].map(({ customerAccountId, serviceTypeId }) => ({ customerAccountId, serviceTypeId }));
  const select = {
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
    events: { where: { toStatus: "CLOSED" as const }, orderBy: { createdAt: "desc" as const }, take: 1, select: { createdAt: true } },
  };
  // Un viaje cerrado ya no se modifica: `updatedAt` ascendente es el orden de cierre.
  const orderBy = [{ updatedAt: "asc" as const }, { id: "asc" as const }];
  const [readyRows, missingRows] = await Promise.all([
    pairs.length
      ? db.trip.findMany({ where: { ...pending, OR: pairs }, select, orderBy, skip: (page - 1) * pageSize, take: pageSize })
      : [],
    db.trip.findMany({ where: { ...pending, ...(pairs.length ? { NOT: { OR: pairs } } : {}) }, select, orderBy, take: MAX_MISSING_LISTED }),
  ]);

  const trips: BillingTripRow[] = [...readyRows, ...missingRows].map((trip) => ({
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
  const board = buildBillingBoard(trips, rates as BillingRate[], new Set());
  return { ...board, billedCount, readyCount, readyTotalMinor, missingCount, page, pageCount, pageSize };
}

/** «Facturados» (FIN-09): marcas del tenant, las más recientes primero. */
export async function getBilledTrips(tenantId: string, options: { page?: number; pageSize?: number } = {}) {
  const db = getDb();
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? BILLING_PAGE_SIZE));
  const total = await db.tripBillingMark.count({ where: { tenantId } });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(options.page ?? 1)), pageCount);
  const marks = await db.tripBillingMark.findMany({
    where: { tenantId },
    orderBy: [{ markedAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    include: { trip: { select: { reference: true, customerAccount: { select: { name: true } } } } },
  });
  const rows = marks.map((mark) => ({
    tripId: mark.tripId,
    reference: mark.trip.reference,
    customerName: mark.trip.customerAccount.name,
    amountMinor: mark.amountMinor,
    currency: mark.currency,
    invoiceRef: mark.invoiceRef,
    markedAt: mark.markedAt,
  }));
  return { rows, total, page, pageCount, pageSize };
}
