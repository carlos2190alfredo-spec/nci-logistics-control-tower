import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** COD-22 y CR-05: orden de lo «más reciente», fecha de Panamá en la respuesta del cliente y identificador reservado. */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({
  requireTenantMembership: async () => session.current,
  requireTenantRole: async () => session.current,
  requireTenantPermission: async () => session.current,
  requireCustomerMembership: async () => session.current,
  requirePlatformRole: async () => (session.current as { user: unknown }).user,
  requiresMfaForRole: () => false,
}));
// La identidad reciente (SEG-08) se prueba en recent-identity.db.test.ts; aquí se da por confirmada.
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));

import { customerRequestAction } from "@/lib/server/request-actions";
import { getTenantActiveTripsPage } from "@/lib/server/tenant-dashboard-data";
import { createTenantFullAction } from "@/lib/server/tenant-actions";

const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const users: string[] = [];

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  const user = await createTestUser(db, "flujo");
  users.push(user.id);
  session.current = {
    user: { id: user.id, name: "Cliente", platformRole: "PLATFORM_SUPER_ADMIN" },
    tenant: { id: tenant.id, slug: tenant.slug },
    membership: { role: "CUSTOMER_ADMIN" },
    customerAccount: { id: basics.customerId, name: "Cliente" },
  };
});

afterAll(async () => {
  vi.useRealTimers();
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("detalles de flujo", () => {
  it("los eventos de un viaje llegan en orden: el último es el más reciente", async () => {
    const trip = await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "ORD-1",
        origin: "A", destination: "B", scheduledAt: new Date(),
      },
    });
    for (const [note, at] of [["nuevo", "2026-07-02T12:00:00Z"], ["viejo", "2026-07-01T12:00:00Z"]] as const) {
      await db.tripEvent.create({ data: { tenantId: tenant.id, tripId: trip.id, toStatus: "REQUESTED", note, createdAt: new Date(at) } });
    }
    const { trips } = await getTenantActiveTripsPage({ tenantId: tenant.id, role: "TENANT_OWNER" } as never, { page: null, phase: null, tripId: trip.id });
    expect(trips.find((item) => item.id === trip.id)?.events.map((event) => event.note)).toEqual(["viejo", "nuevo"]);
  });

  it("la respuesta del cliente lleva la fecha de Panamá, no la de UTC", async () => {
    const request = await db.serviceRequest.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "SR-FLUJO-1",
        status: "INFORMATION_REQUIRED", origin: "A", destination: "B", requestedDate: new Date(), cargoDetails: {},
      },
    });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-07-14T01:30:00Z") }); // 13 de julio, 20:30 en Panamá
    const form = new FormData();
    form.set("requestId", request.id);
    form.set("decision", "provide_info");
    form.set("reason", "El sello es 123.");
    expect(await customerRequestAction(tenant.slug, { status: "idle" }, form)).toMatchObject({ status: "success" });
    vi.useRealTimers();
    const saved = await db.serviceRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect(saved.customerNotes).toContain("[Respuesta del cliente 2026-07-13]");
  });

  it("no se puede crear una empresa con el identificador reservado «pod»", async () => {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      name: "Empresa Pod", legalName: "Empresa Pod S.A.", slug: "pod", planCode: "STARTER", ownerName: "Persona", ownerEmail: "persona@example.test",
    })) form.set(key, value);
    // Cuenta antes y después: la base local puede tener una de antes de que el identificador se reservara.
    const before = await db.tenant.count({ where: { slug: "pod" } });
    const result = await createTenantFullAction({ status: "idle" }, form);
    expect(result).toMatchObject({ status: "error", fieldErrors: { slug: "Ese identificador está reservado." } });
    expect(await db.tenant.count({ where: { slug: "pod" } })).toBe(before);
  });
});
