import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { backfillBillingLines } from "../../scripts/lib/billing-backfill";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Facturación y rentabilidad dicen la misma cifra (ADR-081, FIN-13): acciones reales con sus guardas de sesión,
 * bloqueo del viaje y script de datos anteriores, contra PostgreSQL.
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
import { annulBillingMarkAction, markTripBilledAction } from "@/lib/server/billing-actions";
import { getBillingBoard } from "@/lib/server/billing-data";
import { addFinancialEntryAction, voidFinancialEntryAction } from "@/lib/server/finance-actions";
import { getFinancialLines, getTenantProfitability } from "@/lib/server/finance-data";

const db = connectTestDb();
const users: string[] = [];
const tenants: string[] = [];
let seq = 0;

type Company = { tenant: TestTenant; basics: TenantBasics; owner: Member };

/** Empresa nueva con propietario y, si se pide, una tarifa (en centavos) para su cliente y servicio base. */
async function company(rateMinor: number | null = 100_000): Promise<Company> {
  const tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  tenants.push(tenant.id);
  const basics = await createBasics(db, tenant.id);
  const owner = await createMember(db, tenant.id, "TENANT_OWNER");
  users.push(owner.userId);
  if (rateMinor !== null) await setRate({ tenant, basics, owner }, rateMinor);
  return { tenant, basics, owner };
}

async function setRate(c: Company, amountMinor: number) {
  const pair = { tenantId: c.tenant.id, customerAccountId: c.basics.customerId, serviceTypeId: c.basics.serviceTypeId };
  await db.rateCard.upsert({ where: { tenantId_customerAccountId_serviceTypeId: pair }, create: { ...pair, amountMinor }, update: { amountMinor } });
}

function trip(c: Company, extra: Record<string, unknown> = {}) {
  return db.trip.create({
    data: {
      tenantId: c.tenant.id, customerAccountId: c.basics.customerId, serviceTypeId: c.basics.serviceTypeId, reference: `FU-${++seq}`,
      status: "CLOSED", origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-12-10T12:00:00Z"), ...extra,
    },
  });
}

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const outcome = (promise: Promise<unknown>) => promise.then((value) => value as { status: string; message?: string }, (error: Error) => ({ status: "redirect", message: error.message }));

const add = (c: Company, tripId: string, category: string, amount: string, billable = true) => {
  actAs(c.owner);
  return outcome(addFinancialEntryAction(c.tenant.slug, idleActionResult, form({ tripId, category, amount, ...(billable ? { billable: "on" } : {}) })));
};
const mark = (c: Company, tripId: string) => {
  actAs(c.owner);
  return outcome(markTripBilledAction(c.tenant.slug, tripId, idleActionResult, form({})));
};
const annul = (c: Company, tripId: string) => {
  actAs(c.owner);
  return outcome(annulBillingMarkAction(c.tenant.slug, tripId, idleActionResult, form({ reason: "Recargo tardío" })));
};
const voidLine = (c: Company, entryId: string) => {
  actAs(c.owner);
  return outcome(voidFinancialEntryAction(c.tenant.slug, entryId, idleActionResult, form({ reason: "Mal escrita" })));
};

const lineOf = (tripId: string, category: "TARIFA_BASE" | "RECARGO" | "IMPUESTO" | "PEAJE") =>
  db.tripFinancialEntry.findFirstOrThrow({ where: { tripId, category, voidedAt: null } });
const markOf = (tripId: string) => db.tripBillingMark.findUnique({ where: { tripId } });
const row = async (c: Company, reference: string) => (await getTenantProfitability(c.tenant.id)).trips.find((t) => t.reference === reference);

async function csv(c: Company, kind: "finance" | "billing") {
  actAs(c.owner);
  const response = await exportCsv(new Request("http://localhost/x"), { params: Promise.resolve({ tenantSlug: c.tenant.slug, kind }) });
  expect(response.status).toBe(200);
  return response.text();
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of tenants) await destroyTestTenant(db, id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("el mismo importe en facturación y rentabilidad", () => {
  it("antes de marcar, marcado, anulado y vuelto a marcar", async () => {
    const c = await company();
    const t = await trip(c);
    await add(c, t.id, "RECARGO", "150.00");
    await add(c, t.id, "IMPUESTO", "80.50");
    await add(c, t.id, "REEMBOLSABLE", "33.00", false);
    await add(c, t.id, "PEAJE", "20.00");

    const before = async () => {
      expect(await getBillingBoard(c.tenant.id)).toMatchObject({ readyCount: 1, readyTotalMinor: 115_000 });
      expect((await getBillingBoard(c.tenant.id)).ready[0]).toMatchObject({ amountMinor: 115_000, baseMinor: 100_000, extrasMinor: 15_000 });
      expect(await row(c, t.reference)).toMatchObject({ summary: { revenue: 1150, cost: 20 }, billing: "POR_FACTURAR", toBill: 1150 });
      expect((await getTenantProfitability(c.tenant.id)).toBill).toBe(1150);
    };
    await before();
    expect(await csv(c, "billing")).toContain("1000.00,150.00,1150.00");
    expect(await csv(c, "finance")).toMatch(/,1150,20,1130,[\d.]+,Por facturar,1150/);

    expect((await mark(c, t.id)).message).toContain("aviso=facturado");
    expect(await markOf(t.id)).toMatchObject({ amountMinor: 115_000 });
    const auto = await lineOf(t.id, "TARIFA_BASE");
    expect(auto).toMatchObject({ fromRateCard: true, billable: true });
    expect(Number(auto.amount)).toBe(1000);
    expect(await row(c, t.reference)).toMatchObject({ summary: { revenue: 1150 }, billing: "FACTURADO", toBill: 0 });
    // Cambiar la tarifa no toca lo ya facturado.
    await setRate(c, 120_000);
    expect(await row(c, t.reference)).toMatchObject({ summary: { revenue: 1150 } });
    await setRate(c, 100_000);

    expect((await annul(c, t.id)).message).toContain("aviso=marca-anulada");
    expect(await db.tripFinancialEntry.findUniqueOrThrow({ where: { id: auto.id } })).toMatchObject({ voidReason: "Marca de facturado anulada: Recargo tardío" });
    await before();

    await setRate(c, 120_000);
    await add(c, t.id, "RECARGO", "10.00");
    expect((await mark(c, t.id)).message).toContain("aviso=facturado");
    expect(await markOf(t.id)).toMatchObject({ amountMinor: 136_000 });
    expect(await row(c, t.reference)).toMatchObject({ summary: { revenue: 1360 } });
    expect(await db.tripFinancialEntry.count({ where: { tripId: t.id, fromRateCard: true, voidedAt: null } })).toBe(1);
    expect(await db.auditLog.count({ where: { tenantId: c.tenant.id, action: "trip.billing_mark", entityId: t.id } })).toBe(2);
  });

  it("un viaje facturado no admite ni pierde ingresos facturables; costos, impuesto y no facturables sí", async () => {
    const c = await company();
    const t = await trip(c);
    await add(c, t.id, "RECARGO", "5.00");
    await mark(c, t.id);
    const recargo = await lineOf(t.id, "RECARGO");
    const base = await lineOf(t.id, "TARIFA_BASE");

    expect(await add(c, t.id, "RECARGO", "1.00")).toMatchObject({ status: "error", message: expect.stringContaining("anule primero la marca") });
    expect(await voidLine(c, recargo.id)).toMatchObject({ status: "error", message: expect.stringContaining("anule primero la marca") });
    expect(await voidLine(c, base.id)).toMatchObject({ status: "error" });
    const lines = await getFinancialLines(c.tenant.id, { tripId: t.id, skip: 0, take: 10 });
    expect(lines.lines.every((line) => line.lockedByMark)).toBe(true);
    expect(lines.lines.map((line) => line.automatic).sort()).toEqual([false, true]);

    expect(await add(c, t.id, "PEAJE", "3.00")).toMatchObject({ status: "success" });
    expect(await add(c, t.id, "IMPUESTO", "3.00")).toMatchObject({ status: "success" });
    expect(await add(c, t.id, "AJUSTE", "3.00", false)).toMatchObject({ status: "success" });
    expect((await voidLine(c, (await lineOf(t.id, "PEAJE")).id)).status).toBe("redirect");
    expect(await row(c, t.reference)).toMatchObject({ summary: { revenue: 1005 } });
    expect(await markOf(t.id)).toMatchObject({ amountMinor: 100_500 });

    await annul(c, t.id);
    expect((await voidLine(c, recargo.id)).status).toBe("redirect");
    expect(await row(c, t.reference)).toMatchObject({ summary: { revenue: 1000 } });
  });

  it("dos marcas a la vez, o una marca y un recargo a la vez, no descuadran", async () => {
    const c = await company();
    const doubles = await trip(c);
    const results = await Promise.all([mark(c, doubles.id), mark(c, doubles.id)]);
    expect(results.map((r) => r.message).join(" ")).toContain("aviso=ya-facturado");
    expect(await db.tripFinancialEntry.count({ where: { tripId: doubles.id } })).toBe(1);
    expect(await db.tripBillingMark.count({ where: { tripId: doubles.id } })).toBe(1);

    for (let i = 0; i < 6; i += 1) {
      const t = await trip(c);
      const [, added] = await Promise.all([mark(c, t.id), add(c, t.id, "RECARGO", "25.00")]);
      const marked = (await markOf(t.id))!.amountMinor;
      const lines = await db.tripFinancialEntry.findMany({ where: { tripId: t.id, voidedAt: null } });
      expect(lines.reduce((sum, l) => sum + Math.round(Number(l.amount) * 100), 0)).toBe(marked);
      expect(marked).toBe(added.status === "success" ? 102_500 : 100_000);
    }
  });

  it("no marca un total en cero ni de más de 1,000,000, ni crea líneas al rechazar", async () => {
    const c = await company(100_000_000);
    const over = await trip(c);
    await add(c, over.id, "RECARGO", "0.01");
    expect(await mark(c, over.id)).toMatchObject({ status: "error", message: expect.stringContaining("1,000,000.00") });
    const zero = await trip(c);
    await db.tripFinancialEntry.create({ data: { tenantId: c.tenant.id, tripId: zero.id, kind: "INGRESO", category: "TARIFA_BASE", amount: "0" } });
    expect(await mark(c, zero.id)).toMatchObject({ status: "error" });
    expect(await db.tripBillingMark.count({ where: { tenantId: c.tenant.id } })).toBe(0);
    expect(await db.tripFinancialEntry.count({ where: { tenantId: c.tenant.id, fromRateCard: true } })).toBe(0);
  });

  it("sin tarifa vale la línea «Tarifa base»; cancelado y sin cerrar no reciben tarifa", async () => {
    const c = await company(null);
    const own = await trip(c);
    await add(c, own.id, "TARIFA_BASE", "420.00");
    const onlyExtra = await trip(c);
    await add(c, onlyExtra.id, "RECARGO", "15.00");
    const board = await getBillingBoard(c.tenant.id);
    expect(board).toMatchObject({ readyCount: 1, readyTotalMinor: 42_000, missingCount: 1 });
    expect(board.missingRate).toMatchObject([{ reference: onlyExtra.reference, extrasMinor: 1500 }]);
    // Lo «por facturar» es lo mismo en los dos lados: el que no tiene base no entra.
    expect((await getTenantProfitability(c.tenant.id)).toBill).toBe(420);
    expect(await row(c, onlyExtra.reference)).toMatchObject({ summary: { revenue: 15 }, billing: "SIN_TARIFA", toBill: 0 });
    expect((await mark(c, own.id)).message).toContain("aviso=facturado");
    expect(await db.tripFinancialEntry.count({ where: { tripId: own.id } })).toBe(1);

    await setRate(c, 100_000);
    const cancelled = await trip(c, { status: "CANCELLED" });
    await db.tripFinancialEntry.createMany({
      data: [
        { tenantId: c.tenant.id, tripId: cancelled.id, kind: "INGRESO", category: "TARIFA_BASE", amount: "900" },
        { tenantId: c.tenant.id, tripId: cancelled.id, kind: "COSTO", category: "PEAJE", amount: "7" },
      ],
    });
    const open = await trip(c, { status: "DELIVERED" });
    expect(await row(c, cancelled.reference)).toMatchObject({ summary: { revenue: 0, cost: 7 }, billing: "CANCELADO" });
    expect(await row(c, open.reference)).toBeUndefined();
    expect(await mark(c, cancelled.id)).toMatchObject({ status: "error" });
    expect(await mark(c, open.id)).toMatchObject({ status: "error" });
  });

  it("dos empresas no se mezclan y nadie marca el viaje de otra", async () => {
    const a = await company(100_000);
    const b = await company(7_700);
    const ta = await trip(a);
    await trip(b);
    expect((await getTenantProfitability(a.tenant.id)).total.revenue).toBe(1000);
    expect((await getTenantProfitability(b.tenant.id)).total.revenue).toBe(77);
    expect((await getBillingBoard(b.tenant.id)).readyTotalMinor).toBe(7_700);
    expect(await mark(b, ta.id)).toMatchObject({ status: "error" });
    expect(await markOf(ta.id)).toBeNull();
  });

  it("el periodo y el tope de lectura también cuentan para las tarifas por facturar", async () => {
    const c = await company();
    await trip(c, { scheduledAt: new Date("2026-11-10T12:00:00Z") });
    await trip(c);
    await trip(c);
    const december = { from: new Date("2026-12-01T05:00:00Z"), toExclusive: new Date("2027-01-01T05:00:00Z") };
    expect((await getTenantProfitability(c.tenant.id, december)).total.revenue).toBe(2000);
    expect((await getTenantProfitability(c.tenant.id)).total.revenue).toBe(3000);
    const capped = await getTenantProfitability(c.tenant.id, undefined, { maxLines: 2, pageSize: 1 });
    expect(capped).toMatchObject({ truncated: true, total: { revenue: 2000 } });
    expect(await getTenantProfitability(c.tenant.id, undefined, { maxLines: 3, pageSize: 2 })).toMatchObject({ truncated: false, total: { revenue: 3000 } });
  });
});

describe("marcas anteriores sin línea (script de datos)", () => {
  it("en simulación no escribe; aplicado crea lo que falta, lista lo distinto y se puede repetir", async () => {
    const c = await company();
    const oldMark = async (amountMinor: number, income?: string) => {
      const t = await trip(c);
      if (income) await db.tripFinancialEntry.create({ data: { tenantId: c.tenant.id, tripId: t.id, kind: "INGRESO", category: "TARIFA_BASE", amount: income } });
      await db.tripBillingMark.create({ data: { tenantId: c.tenant.id, tripId: t.id, amountMinor, markedById: c.owner.userId } });
      return t;
    };
    const empty = await oldMark(90_000);
    await oldMark(50_000, "500.00");
    const different = await oldMark(50_000, "450.00");
    const run = (apply: boolean) => backfillBillingLines(db, { apply, tenantSlug: c.tenant.slug });

    const dry = await run(false);
    expect(dry).toMatchObject({ checked: 3, matching: 1 });
    expect(dry.missing.map((m) => m.reference)).toEqual([empty.reference]);
    expect(dry.mismatched).toMatchObject([{ reference: different.reference, markedMinor: 50_000, linesMinor: 45_000 }]);
    expect(await db.tripFinancialEntry.count({ where: { tripId: empty.id } })).toBe(0);
    expect(await row(c, empty.reference)).toBeUndefined();

    expect((await run(true)).missing).toHaveLength(1);
    expect(await row(c, empty.reference)).toMatchObject({ summary: { revenue: 900 }, billing: "FACTURADO" });
    const again = await run(true);
    expect(again).toMatchObject({ checked: 3, matching: 2, missing: [] });
    expect(await db.tripFinancialEntry.count({ where: { tripId: empty.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { tenantId: c.tenant.id, action: "finance.entry.backfill" } })).toBe(1);
    expect(Number((await lineOf(different.id, "TARIFA_BASE")).amount)).toBe(450);

    // Anular una marca corregida por el script también retira su línea: vuelve a mandar la tarifa.
    await annul(c, empty.id);
    expect(await row(c, empty.reference)).toMatchObject({ summary: { revenue: 1000 }, billing: "POR_FACTURAR" });
  });
});
