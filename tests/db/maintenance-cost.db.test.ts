import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/**
 * Mantenimiento (bloque E): al completar se fija el próximo servicio, y el costo se puede añadir o corregir después,
 * siempre con motivo, auditado y sin tocar órdenes de otra empresa. Guardas de sesión reales.
 */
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
import { correctMaintenanceCostAction, transitionMaintenanceOrderAction } from "@/lib/server/maintenance-actions";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let owner: Member;
let staleOwner: Member;
let otherOwner: Member;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const redirected = (promise: Promise<unknown>) => promise.then((value) => value, (error: Error) => error.message);
const correct = (values: Record<string, string>, target = tenant) =>
  correctMaintenanceCostAction(target.slug, idleActionResult, form(values));
const complete = (orderId: string, values: Record<string, string> = {}) =>
  redirected(transitionMaintenanceOrderAction(tenant.slug, idleActionResult, form({ orderId, action: "complete", ...values })));

const order = (extra: Record<string, unknown> = {}) =>
  db.maintenanceOrder.create({
    data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "MC-1", type: "PREVENTIVO", description: "Cambio de aceite", status: "PROGRAMADO", ...extra },
  });
const reload = (id: string) => db.maintenanceOrder.findUniqueOrThrow({ where: { id } });
const logs = (action: string, entityId: string) => db.auditLog.findMany({ where: { tenantId: tenant.id, action, entityId } });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  for (const id of [tenant.id, other.id]) {
    await db.tenantFeature.create({ data: { tenantId: id, key: "module.maintenance", enabled: true } });
  }
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  staleOwner = await createMember(db, tenant.id, "TENANT_OWNER", { recentIdentity: false });
  otherOwner = await createMember(db, other.id, "TENANT_OWNER");
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of [tenant.id, other.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner.userId, staleOwner.userId, otherOwner.userId]);
  await db.$disconnect();
});

describe("completar una orden", () => {
  it("guarda el próximo servicio que se fija al completar", async () => {
    actAs(owner);
    const open = await order({ odometerKm: 40_000 });
    await complete(open.id, { cost: "80.00", nextServiceAt: "2999-03-10", nextServiceKm: "45000" });
    const done = await reload(open.id);
    expect(done.status).toBe("COMPLETADO");
    expect(done.nextServiceAt?.toISOString().slice(0, 10)).toBe("2999-03-10");
    expect(done.nextServiceKm).toBe(45_000);
    const [log] = await logs("maintenance.transition", open.id);
    expect(log.after).toMatchObject({ status: "COMPLETADO", cost: "80.00", nextServiceAt: "2999-03-10", nextServiceKm: 45_000 });
  });

  it("sin escribir nada conserva el próximo servicio ya anotado", async () => {
    actAs(owner);
    const open = await order({ nextServiceKm: 90_000, nextServiceAt: new Date("2999-01-01T00:00:00Z") });
    await complete(open.id);
    const done = await reload(open.id);
    expect(done.nextServiceKm).toBe(90_000);
    expect(done.nextServiceAt?.toISOString().slice(0, 10)).toBe("2999-01-01");
  });

  it("rechaza una fecha pasada o un km que no avanza, sin completar", async () => {
    actAs(owner);
    const open = await order({ odometerKm: 40_000 });
    expect(await complete(open.id, { nextServiceAt: "2001-01-01" })).toMatchObject({ status: "error" });
    expect(await complete(open.id, { nextServiceKm: "39000" })).toMatchObject({ status: "error" });
    expect((await reload(open.id)).status).toBe("PROGRAMADO");
  });

  it("cambiar al completar un costo ya anotado pide motivo y queda auditado", async () => {
    actAs(owner);
    const open = await order({ cost: "50.00" });
    expect(await complete(open.id, { cost: "75.50" })).toMatchObject({ status: "error", fieldErrors: { costReason: expect.any(String) } });
    expect((await reload(open.id)).status).toBe("PROGRAMADO");
    await complete(open.id, { cost: "75.50", costReason: "Repuesto adicional" });
    expect(Number((await reload(open.id)).cost)).toBe(75.5);
    const [log] = await logs("maintenance.transition", open.id);
    expect(log.before).toMatchObject({ cost: "50" });
    expect(log.after).toMatchObject({ cost: "75.50", reason: "Repuesto adicional" });
  });
});

describe("añadir o corregir el costo después", () => {
  it("añade el costo a una orden completada, con motivo y auditado", async () => {
    actAs(owner);
    const done = await order({ status: "COMPLETADO", completedAt: new Date() });
    expect(await correct({ orderId: done.id, cost: "120.00", reason: " " })).toMatchObject({ status: "error" });
    expect(await correct({ orderId: done.id, cost: "-1", reason: "Factura" })).toMatchObject({ status: "error" });
    expect((await reload(done.id)).cost).toBeNull();
    expect(await correct({ orderId: done.id, cost: "120.00", reason: "Factura del taller" })).toMatchObject({ status: "success" });
    expect(Number((await reload(done.id)).cost)).toBe(120);
    const [log] = await logs("maintenance.cost", done.id);
    expect(log.before).toMatchObject({ cost: null });
    expect(log.after).toMatchObject({ cost: "120.00", reason: "Factura del taller" });
  });

  it("corregir el costo de una orden completada pide confirmar la identidad", async () => {
    const done = await order({ status: "COMPLETADO", completedAt: new Date(), cost: "10.00" });
    actAs(staleOwner);
    const blocked = await correct({ orderId: done.id, cost: "12.00", reason: "Factura corregida" });
    expect(blocked).toMatchObject({ status: "error", reauth: expect.any(Object) });
    expect(Number((await reload(done.id)).cost)).toBe(10);
    actAs(owner);
    expect(await correct({ orderId: done.id, cost: "12.00", reason: "Factura corregida" })).toMatchObject({ status: "success" });
    expect(Number((await reload(done.id)).cost)).toBe(12);
  });

  it("no toca órdenes canceladas ni de otra empresa", async () => {
    actAs(owner);
    const cancelled = await order({ status: "CANCELADO" });
    expect(await correct({ orderId: cancelled.id, cost: "5.00", reason: "Revisión" })).toMatchObject({ status: "error" });
    const mine = await order({ status: "COMPLETADO" });
    actAs(otherOwner);
    expect(await correct({ orderId: mine.id, cost: "5.00", reason: "No es mía" }, other)).toMatchObject({ status: "error" });
    expect((await reload(mine.id)).cost).toBeNull();
  });
});
