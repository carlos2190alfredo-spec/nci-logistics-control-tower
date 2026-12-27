import { getDb } from "@/lib/server/db";
import { escapeLikePattern } from "@/lib/server/like";

/**
 * Enlace de un registro de la empresa (contenedor, orden de carga peligrosa) con su cliente y su viaje. Sin
 * "use server": el tenantId llega de la sesión, nunca del navegador.
 */
export type CustomerTripLink =
  | { ok: false; field: "customerAccountId" | "tripReference"; error: string }
  | { ok: true; data: { customerAccountId: string | null; tripId: string | null } };

/** Cliente y viaje del formulario, comprobados contra la empresa. Sin cliente elegido se toma el del viaje. */
export async function resolveCustomerTripLink(
  tenantId: string,
  customerAccountId: string | undefined,
  tripReference: string | undefined,
): Promise<CustomerTripLink> {
  const db = getDb();
  const customer = customerAccountId
    ? await db.customerAccount.findFirst({ where: { id: customerAccountId, tenantId }, select: { id: true } })
    : null;
  if (customerAccountId && !customer) return { ok: false, field: "customerAccountId", error: "El cliente no existe en su empresa." };
  const trip = tripReference
    ? await db.trip.findFirst({
        where: { tenantId, reference: { equals: escapeLikePattern(tripReference), mode: "insensitive" } },
        select: { id: true, customerAccountId: true },
      })
    : null;
  if (tripReference && !trip) return { ok: false, field: "tripReference", error: "El viaje no existe en su empresa." };
  if (trip && customer && trip.customerAccountId !== customer.id) {
    return { ok: false, field: "tripReference", error: "Ese viaje es de otro cliente." };
  }
  return { ok: true, data: { customerAccountId: customer?.id ?? trip?.customerAccountId ?? null, tripId: trip?.id ?? null } };
}

/** Clientes y viajes entre los que se puede elegir, y los que el registro ya tiene. */
export async function getCustomerTripOptions(
  tenantId: string,
  current?: { customerAccountId: string | null; tripId: string | null },
) {
  const db = getDb();
  const tripSelect = { id: true, reference: true, origin: true, destination: true } as const;
  const [customers, trips, currentTrip] = await Promise.all([
    db.customerAccount.findMany({
      where: { tenantId, OR: [{ active: true }, ...(current?.customerAccountId ? [{ id: current.customerAccountId }] : [])] },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    db.trip.findMany({ where: { tenantId }, select: tripSelect, orderBy: { scheduledAt: "desc" }, take: 100 }),
    current?.tripId ? db.trip.findFirst({ where: { id: current.tripId, tenantId }, select: tripSelect }) : null,
  ]);
  return { customers, trips, currentTrip };
}

export type CustomerTripOptions = Awaited<ReturnType<typeof getCustomerTripOptions>>;
