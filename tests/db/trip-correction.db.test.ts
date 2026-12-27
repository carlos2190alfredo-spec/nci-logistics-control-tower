import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, type TestTenant } from "./helpers/tenants";

/** Corregir un viaje: con la base real, y sin salir de la empresa. */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

import { idleActionResult } from "@/lib/server/action-result";
import { correctTripAction } from "@/lib/server/trip-correction-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;
let ids: { tripId: string; customerId: string; serviceId: string; requestId: string; foreignCustomerId: string };

async function correct(fields: Partial<Record<"origin" | "destination" | "customerAccountId" | "serviceTypeId", string>>) {
  actAs(owner);
  const data = new FormData();
  const values = { tripId: ids.tripId, origin: "Colón", destination: "David", customerAccountId: ids.customerId, serviceTypeId: ids.serviceId, ...fields };
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return (await correctTripAction(a.slug, idleActionResult, data)) as { status: string };
}

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  const customer = await db.customerAccount.create({ data: { tenantId: a.id, code: "CL-1", name: "Uno" } });
  const foreign = await db.customerAccount.create({ data: { tenantId: b.id, code: "CL-X", name: "Ajeno" } });
  const service = await db.serviceType.create({ data: { tenantId: a.id, code: "SECA", name: "Carga seca", requiresEquipment: false } });
  const request = await db.serviceRequest.create({
    data: {
      tenantId: a.id, customerAccountId: customer.id, serviceTypeId: service.id, reference: "SR-C-1", status: "CONVERTED",
      origin: "Colón", destination: "David", requestedDate: new Date("2099-03-01T13:00:00Z"), source: "PHONE",
    },
  });
  const trip = await db.trip.create({
    data: {
      tenantId: a.id, customerAccountId: customer.id, serviceTypeId: service.id, serviceRequestId: request.id,
      reference: "TR-C-1", status: "CONFIRMED", origin: "Colón", destination: "David",
      scheduledAt: new Date("2099-03-01T13:00:00Z"), eta: new Date("2099-03-01T18:00:00Z"),
    },
  });
  ids = { tripId: trip.id, customerId: customer.id, serviceId: service.id, requestId: request.id, foreignCustomerId: foreign.id };
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("corregir un viaje (BD real)", () => {
  it("corrige viaje y solicitud, borra la llegada estimada y audita", async () => {
    expect((await correct({ destination: "Santiago" })).status).toBe("success");
    const trip = await db.trip.findUniqueOrThrow({ where: { id: ids.tripId } });
    expect(trip).toMatchObject({ destination: "Santiago", eta: null, status: "CONFIRMED" });
    expect((await db.serviceRequest.findUniqueOrThrow({ where: { id: ids.requestId } })).destination).toBe("Santiago");
    expect(await db.auditLog.count({ where: { tenantId: a.id, action: "trip.correct", entityId: ids.tripId } })).toBe(1);
    expect(await db.tripEvent.count({ where: { tripId: ids.tripId, visibleToCustomer: false } })).toBe(1);
  });

  it("el cliente de otra empresa no se puede asignar", async () => {
    expect((await correct({ destination: "Santiago", customerAccountId: ids.foreignCustomerId })).status).toBe("error");
    expect((await db.trip.findUniqueOrThrow({ where: { id: ids.tripId } })).customerAccountId).toBe(ids.customerId);
  });

  it("con un movimiento registrado, el cliente ya no cambia", async () => {
    const other = await db.customerAccount.create({ data: { tenantId: a.id, code: "CL-2", name: "Dos" } });
    await db.tripFinancialEntry.create({
      data: { tenantId: a.id, tripId: ids.tripId, kind: "COSTO", category: "PEAJE", amount: "5.00", currency: "USD", createdById: owner.userId },
    });
    expect((await correct({ destination: "Santiago", customerAccountId: other.id })).status).toBe("error");
  });
});
