import { getDb } from "@/lib/server/db";

/**
 * Contenedores y órdenes de carga peligrosa enlazados a unos viajes, para la pantalla del conductor y la tarjeta del
 * viaje. Sin "use server": la empresa llega de la sesión y toda consulta filtra por ella.
 * `containers: false` cuando la empresa no tiene el módulo: no se consultan.
 */
export async function getTripCargo(tenantId: string, tripIds: string[], options: { containers: boolean }) {
  const db = getDb();
  const [containers, hazmat] = tripIds.length
    ? await Promise.all([
        options.containers
          ? db.container.findMany({
              where: { tenantId, tripId: { in: tripIds }, status: { not: "CANCELADO" } },
              select: {
                id: true,
                tripId: true,
                reference: true,
                status: true,
                containerNumber: true,
                sealNumber: true,
                booking: true,
                availableAt: true,
                appointmentAt: true,
                pickupDeadline: true,
                gateOutAt: true,
                returnDeadline: true,
                emptyReturnedAt: true,
              },
              orderBy: { reference: "asc" },
            })
          : [],
        // Las mismas órdenes que frenan la salida: las canceladas y las cerradas ya no cuentan.
        db.hazmatShipment.findMany({
          where: { tenantId, tripId: { in: tripIds }, status: { notIn: ["CANCELADA", "EXPEDIENTE_CERRADO"] } },
          select: {
            id: true,
            tripId: true,
            reference: true,
            productName: true,
            unNumber: true,
            hazardClass: true,
            approvedAt: true,
            emergencyContacts: true,
            authorizedRoute: true,
            authorizedSchedule: true,
          },
          orderBy: { reference: "asc" },
        }),
      ])
    : [[], []];

  return new Map(
    tripIds.map((tripId) => [
      tripId,
      { containers: containers.filter((row) => row.tripId === tripId), hazmat: hazmat.filter((row) => row.tripId === tripId) },
    ]),
  );
}

export type TripCargo = NonNullable<ReturnType<Awaited<ReturnType<typeof getTripCargo>>["get"]>>;
