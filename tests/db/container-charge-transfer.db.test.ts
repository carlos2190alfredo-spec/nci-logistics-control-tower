import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** FIN-05: un cargo de contenedor cerrado pasa una sola vez a las cuentas de un viaje de la misma empresa. */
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
import { transferContainerChargeAction } from "@/lib/server/container-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;
let owner: Member;
let containerId: string;
let seq = 0;

function trip(tenantId: string, basics: TenantBasics, reference: string) {
  return db.trip.create({
    data: {
      tenantId, reference, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId,
      status: "CLOSED", origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-12-10T12:00:00Z"),
    },
  });
}

const charge = (extra: { status?: "PROYECTADO" | "CERRADO"; actualAmount?: string | null } = {}) =>
  db.containerCharge.create({
    data: { tenantId: a.id, containerId, type: "DEMURRAGE", status: "CERRADO", actualAmount: "300.50", ...extra },
  });

async function transfer(chargeId: string, side: "COBRO" | "PAGO", tripReference: string) {
  actAs(owner);
  const data = new FormData();
  data.set("chargeId", chargeId);
  data.set("side", side);
  data.set("tripReference", tripReference);
  return (await transferContainerChargeAction(a.slug, idleActionResult, data)) as { status: string; message?: string };
}

const lines = (tripId: string) => db.tripFinancialEntry.findMany({ where: { tripId } });

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  containerId = (await db.container.create({ data: { tenantId: a.id, reference: "ZZ-CT-1", operationType: "IMPORTACION" } })).id;
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("pasar un cargo de contenedor al viaje (BD real)", () => {
  it("lo cobrado entra como ingreso, el cargo queda conciliado y no se puede repetir", async () => {
    const t = await trip(a.id, basicsA, `ZZ-CH-${++seq}`);
    const c = await charge();

    const [first, second] = await Promise.all([transfer(c.id, "COBRO", t.reference.toLowerCase()), transfer(c.id, "COBRO", t.reference)]);

    expect([first.status, second.status].sort()).toEqual(["error", "success"]);
    const saved = await lines(t.id);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ kind: "INGRESO", category: "DEMURRAGE_FACTURABLE", billable: true });
    expect(Number(saved[0]!.amount)).toBe(300.5);
    expect((await db.containerCharge.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("CONCILIADO");
    expect((await db.container.findUniqueOrThrow({ where: { id: containerId } })).tripId).toBe(t.id);
  });

  it("lo pagado entra como costo", async () => {
    const t = await trip(a.id, basicsA, `ZZ-CH-${++seq}`);
    expect((await transfer((await charge()).id, "PAGO", t.reference)).status).toBe("success");
    expect((await lines(t.id))[0]).toMatchObject({ kind: "COSTO", category: "DEMURRAGE_COSTO", billable: false });
  });

  it("no usa el viaje de otra empresa ni un cargo sin cerrar", async () => {
    const other = await trip(b.id, basicsB, `ZZ-CH-${++seq}`);
    const own = await trip(a.id, basicsA, `ZZ-CH-${++seq}`);

    expect((await transfer((await charge()).id, "COBRO", other.reference)).status).toBe("error");
    expect((await transfer((await charge({ status: "PROYECTADO" })).id, "COBRO", own.reference)).status).toBe("error");
    expect(await lines(other.id)).toHaveLength(0);
    expect(await lines(own.id)).toHaveLength(0);
  });
});
