import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/** Al nacer un viaje se registra su contenedor con lo ya escrito (ADR-090), sin duplicar y sin estorbar al corregir. */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current, requireCustomerMembership: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
vi.mock("@/lib/server/party-mail", () => ({ mailCustomerAboutTrip: vi.fn(), mailCustomerAboutRequest: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { confirmRequestAsTripAction } from "@/lib/server/request-actions";
import { correctTripAction } from "@/lib/server/trip-correction-actions";
import { createTripByOperationsAction } from "@/lib/server/trip-create-actions";

const db = connectTestDb();
const users: string[] = [];
const tenants: string[] = [];
let tenant: TestTenant;
let basics: TenantBasics;
let actorId: string;
let otherCustomerId: string;

async function company(planCode: "STARTER" | "PROFESSIONAL") {
  const created = await createTestTenant(db, { planCode });
  tenants.push(created.id);
  return { created, basics: await createBasics(db, created.id) };
}
const use = (of: TestTenant) => {
  session.current = {
    user: { id: actorId, name: "Operaciones" },
    tenant: { id: of.id, slug: of.slug, name: "Empresa", isDemo: false, branding: null },
    membership: { role: "OWNER" },
  };
};
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const newTrip = (of: TenantBasics, values: Record<string, string> = {}) =>
  form({
    customerAccountId: of.customerId,
    serviceTypeId: of.serviceTypeId,
    origin: "Puerto de Cristóbal",
    destination: "Juan Díaz",
    scheduledAt: "2027-06-01T09:30",
    clientRequestKey: crypto.randomUUID(),
    containerNumber: "MSCU1234567",
    containerSize: "40HC",
    containerType: "Dry",
    sealNumber: "S-1",
    bookingReference: "BK-1",
    ...values,
  });
const create = async (data: FormData) => {
  await expect(createTripByOperationsAction("x", idleActionResult, data)).rejects.toThrow("REDIRECT");
};
const lastTrip = (of: TestTenant) => db.trip.findFirstOrThrow({ where: { tenantId: of.id }, orderBy: { reference: "desc" } });
const containersOf = (tripId: string) => db.container.findMany({ where: { tripId } });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  const user = await createTestUser(db, "operaciones");
  users.push(user.id);
  actorId = user.id;
  ({ created: tenant, basics } = await company("PROFESSIONAL"));
  otherCustomerId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-2", name: "Otro cliente" } })).id;
});

afterAll(async () => {
  for (const id of tenants) await destroyTestTenant(db, id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("contenedor al crear el viaje", () => {
  it("«Nuevo viaje» lo registra con lo escrito y deja constancia", async () => {
    use(tenant);
    await create(newTrip(basics));
    const trip = await lastTrip(tenant);
    const [container] = await containersOf(trip.id);
    expect(container).toMatchObject({
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      reference: `${trip.reference}-CONT`,
      containerNumber: "MSCU1234567",
      sealNumber: "S-1",
      booking: "BK-1",
      size: "S40",
      type: "SECO",
      status: "SOLICITUD_RECIBIDA",
    });
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "container.create", entityId: container.id } })).toBe(1);

    // Corregir el cliente y el destino se lo lleva: nació con el viaje y nadie lo ha tocado.
    const result = await correctTripAction(
      "x",
      idleActionResult,
      form({
        tripId: trip.id,
        origin: trip.origin,
        destination: "Tocumen",
        customerAccountId: otherCustomerId,
        serviceTypeId: basics.serviceTypeId,
      }),
    );
    expect(result).toMatchObject({ status: "success" });
    expect(await db.container.findUniqueOrThrow({ where: { id: container.id } })).toMatchObject({
      customerAccountId: otherCustomerId,
      destination: "Tocumen",
    });

    // En cuanto se trabaja con él, ya no se puede cambiar de cliente.
    await db.container.update({ where: { id: container.id }, data: { status: "LIBERADO" } });
    expect(
      await correctTripAction(
        "x",
        idleActionResult,
        form({ tripId: trip.id, origin: trip.origin, destination: "Tocumen", customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId }),
      ),
    ).toMatchObject({ status: "error" });
  });

  it("si ese número ya estaba registrado sin viaje, lo enlaza en vez de duplicarlo", async () => {
    use(tenant);
    const registered = await db.container.create({
      data: { tenantId: tenant.id, customerAccountId: basics.customerId, reference: "CT-PREVIO", operationType: "IMPORTACION", containerNumber: "TGHU7654321" },
    });
    await create(newTrip(basics, { containerNumber: "tghu7654321" }));
    const trip = await lastTrip(tenant);
    expect((await containersOf(trip.id)).map((row) => row.id)).toEqual([registered.id]);
  });

  it("al aceptar una solicitud del cliente también", async () => {
    use(tenant);
    const request = await db.serviceRequest.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: basics.customerId,
        serviceTypeId: basics.serviceTypeId,
        reference: "SR-PORTAL",
        status: "REQUESTED",
        source: "PORTAL",
        origin: "MIT",
        destination: "Balboa",
        requestedDate: new Date("2027-06-02T12:00:00Z"),
        cargoDetails: { contact: {}, container: { number: "CMAU1111111", size: "20'", loadStatus: "EMPTY" } },
      },
    });
    expect(await confirmRequestAsTripAction("x", idleActionResult, form({ requestId: request.id }))).toMatchObject({ status: "success" });
    const trip = await db.trip.findFirstOrThrow({ where: { serviceRequestId: request.id } });
    expect(await containersOf(trip.id)).toMatchObject([{ containerNumber: "CMAU1111111", size: "S20", fill: "VACIO" }]);
  });

  it("sin datos de contenedor, o sin el módulo en el plan, no crea nada", async () => {
    use(tenant);
    await create(newTrip(basics, { containerNumber: "", containerSize: "", containerType: "", sealNumber: "", bookingReference: "" }));
    expect(await containersOf((await lastTrip(tenant)).id)).toEqual([]);

    const starter = await company("STARTER");
    use(starter.created);
    await create(newTrip(starter.basics));
    expect(await db.container.count({ where: { tenantId: starter.created.id } })).toBe(0);
  });
});
