import type { Prisma, TenantRole } from "@/generated/prisma";
import { containerFromCargo, type CargoContainer } from "@/lib/domain/trip-container";
import { audit } from "@/lib/server/audit";
import type { Tx } from "@/lib/server/trip-creation";

/**
 * Al nacer un viaje, su contenedor se registra con los datos que ya se escribieron, para no teclearlos otra vez.
 * Sin "use server". Solo usa `tx`: el llamador comprueba ANTES de abrir la transacción que la empresa tiene el módulo
 * y que ya tomó el bloqueo de la empresa (`lockTenantForCreate`).
 * Si ese cliente ya tenía registrado el mismo número sin viaje, se enlaza en vez de duplicarlo.
 */
export async function createContainerForTrip(
  tx: Tx,
  input: {
    tenantId: string;
    actorId: string;
    actorRole: TenantRole;
    trip: { id: string; reference: string; customerAccountId: string; origin: string; destination: string };
    cargoDetails: unknown;
    serviceName: string;
  },
): Promise<void> {
  const { tenantId, actorId, actorRole, trip } = input;
  const data = containerFromCargo(input.cargoDetails, input.serviceName);
  if (!data) return;

  if (data.containerNumber) {
    const registered = await tx.container.findFirst({
      where: {
        tenantId,
        customerAccountId: trip.customerAccountId,
        tripId: null,
        status: { notIn: ["EXPEDIENTE_CERRADO", "CANCELADO"] },
        containerNumber: { equals: data.containerNumber, mode: "insensitive" },
      },
      orderBy: { createdAt: "desc" },
    });
    if (registered) {
      await tx.container.updateMany({ where: { id: registered.id, tenantId, tripId: null }, data: { tripId: trip.id } });
      await audit({
        tenantId,
        actorId,
        actorRole,
        action: "container.update",
        entity: "Container",
        entityId: registered.id,
        before: { tripId: null },
        after: { reference: registered.reference, tripId: trip.id, tripReference: trip.reference },
      }, tx);
      return;
    }
  }
  await createNew(tx, input, data);
}

async function createNew(
  tx: Tx,
  { tenantId, actorId, actorRole, trip }: Parameters<typeof createContainerForTrip>[1],
  data: CargoContainer,
) {
  const base = tripContainerReference(trip.reference);
  const taken = new Set(
    (await tx.container.findMany({ where: { tenantId, reference: { startsWith: base } }, select: { reference: true } })).map(
      (row) => row.reference,
    ),
  );
  let reference = base;
  for (let n = 2; taken.has(reference); n += 1) reference = `${base}-${n}`;

  const container = await tx.container.create({
    data: {
      ...data,
      tenantId,
      reference,
      tripId: trip.id,
      customerAccountId: trip.customerAccountId,
      origin: trip.origin,
      destination: trip.destination,
    },
  });
  await audit({
    tenantId,
    actorId,
    actorRole,
    action: "container.create",
    entity: "Container",
    entityId: container.id,
    after: { reference, operationType: data.operationType, tripReference: trip.reference },
  }, tx);
}

/** Referencia del expediente que se crea solo junto al viaje. */
export function tripContainerReference(tripReference: string): string {
  return `${tripReference}-CONT`;
}

/**
 * El expediente que se creó solo y con el que nadie ha trabajado (sin avanzar, sin cargos ni archivos). Es parte del
 * viaje: al corregir el viaje lo sigue, en vez de impedir la corrección.
 */
export function untouchedTripContainer(tripReference: string) {
  return {
    reference: { startsWith: tripContainerReference(tripReference) },
    status: "SOLICITUD_RECIBIDA",
    charges: { none: {} },
    fileAttachments: { none: {} },
  } satisfies Prisma.ContainerWhereInput;
}
