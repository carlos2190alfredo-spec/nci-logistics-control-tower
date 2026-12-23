import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Pendientes de dinero y exportaciones de la auditoría (FIN-06/07/09/10/11/13, DB-15): una sola moneda, el tipo sale
 * de la categoría, «facturado» se puede consultar y deshacer, el costo de mantenimiento se anota al completar y
 * ninguna descarga entrega una parte como si fuera el total. Guardas de sesión reales.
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

import { GET as exportCsv } from "@/app/api/t/[tenantSlug]/export/[kind]/route";
import { idleActionResult } from "@/lib/server/action-result";
import { annulBillingMarkAction } from "@/lib/server/billing-actions";
import { getBilledTrips } from "@/lib/server/billing-data";
import { addContainerChargeAction } from "@/lib/server/container-actions";
import { addFinancialEntryAction } from "@/lib/server/finance-actions";
import { getTenantProfitability } from "@/lib/server/finance-data";
import { transitionMaintenanceOrderAction } from "@/lib/server/maintenance-actions";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let otherBasics: TenantBasics;
let owner: Member;
let otherOwner: Member;
let seq = 0;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const redirected = (promise: Promise<unknown>) => promise.then(() => "sin redirección", (error: Error) => error.message);

function trip(extra: Record<string, unknown> = {}, target = tenant, base = basics) {
  const n = ++seq;
  return db.trip.create({
    data: {
      tenantId: target.id, customerAccountId: base.customerId, serviceTypeId: base.serviceTypeId, reference: `ME-${n}`,
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(Date.now() + n * 86_400_000), status: "CLOSED", ...extra,
    },
  });
}

const addEntry = (values: Record<string, string>) =>
  addFinancialEntryAction(tenant.slug, idleActionResult, form({ category: "COMBUSTIBLE", amount: "10.00", ...values }));

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, tenant.id);
  otherBasics = await createBasics(db, other.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  otherOwner = await createMember(db, other.id, "TENANT_OWNER");
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of [tenant.id, other.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner.userId, otherOwner.userId]);
  await db.$disconnect();
});

describe("líneas financieras (FIN-06, FIN-07, FIN-11)", () => {
  it("rechaza otra moneda y guarda USD", async () => {
    actAs(owner);
    const target = await trip();
    expect(await addEntry({ tripId: target.id, kind: "COSTO", currency: "EUR" })).toMatchObject({ status: "error" });
    expect(await addEntry({ tripId: target.id, kind: "COSTO" })).toMatchObject({ status: "success" });
    const saved = await db.tripFinancialEntry.findMany({ where: { tripId: target.id } });
    expect(saved.map((entry) => entry.currency)).toEqual(["USD"]);
  });

  it("un costo no queda como ingreso aunque el formulario lo diga", async () => {
    actAs(owner);
    const target = await trip();
    await addEntry({ tripId: target.id, kind: "INGRESO" });
    await addEntry({ tripId: target.id, category: "TARIFA_BASE" });
    const saved = await db.tripFinancialEntry.findMany({ where: { tripId: target.id }, orderBy: { category: "asc" } });
    expect(Object.fromEntries(saved.map((entry) => [entry.category, entry.kind]))).toEqual({ TARIFA_BASE: "INGRESO", COMBUSTIBLE: "COSTO" });
  });

  it("admite un viaje antiguo por su referencia, solo de la propia empresa", async () => {
    const old = await trip();
    const foreign = await trip({}, other, otherBasics);
    actAs(owner);
    expect(await addEntry({ tripReference: foreign.reference })).toMatchObject({ status: "error" });
    expect(await addEntry({ tripReference: ` ${old.reference.toLowerCase()} ` })).toMatchObject({ status: "success" });
    expect(await db.tripFinancialEntry.count({ where: { tripId: old.id } })).toBe(1);
    expect(await db.tripFinancialEntry.count({ where: { tripId: foreign.id } })).toBe(0);
  });

  it("un cargo de contenedor en otra moneda se rechaza", async () => {
    actAs(owner);
    const container = await db.container.create({
      data: { tenantId: tenant.id, customerAccountId: basics.customerId, reference: "ME-CT-1", operationType: "IMPORTACION", size: "S40", type: "SECO", status: "SOLICITUD_RECIBIDA" },
    });
    const result = await addContainerChargeAction(tenant.slug, idleActionResult, form({ containerId: container.id, type: "DEMURRAGE", currency: "EUR", ratePerDay: "5" }));
    expect(result).toMatchObject({ status: "error" });
    expect(await db.containerCharge.count({ where: { containerId: container.id } })).toBe(0);
  });
});

describe("rentabilidad por cliente (FIN-13)", () => {
  it("dos clientes con el mismo nombre no se suman en una fila", async () => {
    actAs(owner);
    const twin = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-GEMELO", name: "Cliente base" } });
    const a = await trip();
    const b = await trip({ customerAccountId: twin.id });
    await addEntry({ tripId: a.id, category: "TARIFA_BASE" });
    await addEntry({ tripId: b.id, category: "TARIFA_BASE" });
    const { byClient } = await getTenantProfitability(tenant.id);
    expect(byClient).toHaveLength(2);
    expect(new Set(byClient.map((row) => row.label)).size).toBe(2);
  });
});

describe("facturados (FIN-09)", () => {
  it("se consultan, y anular exige motivo, respeta la empresa y deja rastro", async () => {
    const closed = await trip();
    await db.tripBillingMark.create({ data: { tenantId: tenant.id, tripId: closed.id, amountMinor: 12_500, invoiceRef: "F-9", markedById: owner.userId } });
    expect((await getBilledTrips(tenant.id)).rows.map((row) => row.reference)).toContain(closed.reference);
    expect((await getBilledTrips(other.id)).total).toBe(0);

    actAs(otherOwner);
    expect(await annulBillingMarkAction(other.slug, closed.id, idleActionResult, form({ reason: "no es mío" }))).toMatchObject({ status: "error" });
    actAs(owner);
    expect(await annulBillingMarkAction(tenant.slug, closed.id, idleActionResult, form({ reason: " " }))).toMatchObject({ status: "error" });
    expect(await db.tripBillingMark.count({ where: { tripId: closed.id } })).toBe(1);

    expect(await redirected(annulBillingMarkAction(tenant.slug, closed.id, idleActionResult, form({ reason: "Factura equivocada" })))).toContain("aviso=marca-anulada");
    expect(await db.tripBillingMark.count({ where: { tripId: closed.id } })).toBe(0);
    const log = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "trip.billing_mark.annul", entityId: closed.id } });
    expect(log.before).toMatchObject({ amountMinor: 12_500, invoiceRef: "F-9" });
    expect(log.after).toMatchObject({ reason: "Factura equivocada" });
  });
});

describe("costo al completar un mantenimiento (FIN-10)", () => {
  const order = () =>
    db.maintenanceOrder.create({ data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "ME-V", type: "CORRECTIVO", description: "Frenos", status: "PROGRAMADO" } });

  it("guarda el costo escrito y rechaza uno mal escrito sin completar", async () => {
    actAs(owner);
    const good = await order();
    const bad = await order();
    await redirected(transitionMaintenanceOrderAction(tenant.slug, idleActionResult, form({ orderId: good.id, action: "complete", cost: "149.90" })));
    expect(await redirected(transitionMaintenanceOrderAction(tenant.slug, idleActionResult, form({ orderId: bad.id, action: "complete", cost: "-3" })))).toContain("aviso=costo-invalido");
    expect(Number((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: good.id } })).cost)).toBe(149.9);
    expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: bad.id } })).status).toBe("PROGRAMADO");
  });
});

describe("descargas completas o ninguna (DB-15)", () => {
  it("con más filas que el tope responde 422 en lugar de entregar una parte", async () => {
    await db.container.createMany({
      data: Array.from({ length: 5_001 }, (_, i) => ({
        tenantId: other.id, customerAccountId: otherBasics.customerId, reference: `TOPE-${i}`, operationType: "IMPORTACION" as const, size: "S40" as const, type: "SECO" as const, status: "SOLICITUD_RECIBIDA" as const,
      })),
    });
    actAs(otherOwner);
    const response = await exportCsv(new Request("http://localhost/x"), { params: Promise.resolve({ tenantSlug: other.slug, kind: "containers" }) });
    expect(response.status).toBe(422);
    actAs(owner);
    const small = await exportCsv(new Request("http://localhost/x"), { params: Promise.resolve({ tenantSlug: tenant.slug, kind: "containers" }) });
    expect(small.status).toBe(200);
  }, 120_000);
});
