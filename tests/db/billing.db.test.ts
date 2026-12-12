import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBillingBoard, getRateCards } from "@/lib/server/billing-data";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Tarifario y «Listo para facturar» contra PostgreSQL real (ADR-042). */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;
let seq = 0;

const trip = (tenant: TestTenant, basics: TenantBasics, status: "CLOSED" | "DELIVERED" | "EVIDENCE_APPROVED", reference?: string) =>
  db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: reference ?? `ZZ-BILL-${++seq}`,
      status,
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date("2026-12-01T12:00:00Z"),
    },
  });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("tarifario (BD real)", () => {
  it("solo permite una tarifa por (tenant, cliente, servicio)", async () => {
    const data = { tenantId: a.id, customerAccountId: basicsA.customerId, serviceTypeId: basicsA.serviceTypeId, amountMinor: 125050 };
    await db.rateCard.create({ data });
    await expect(db.rateCard.create({ data })).rejects.toMatchObject({ code: "P2002" });
    // El upsert (lo que usa la acción) cambia el monto y reactiva, sin duplicar.
    const where = { tenantId_customerAccountId_serviceTypeId: { tenantId: a.id, customerAccountId: basicsA.customerId, serviceTypeId: basicsA.serviceTypeId } };
    await db.rateCard.update({ where, data: { active: false } });
    const saved = await db.rateCard.upsert({ where, create: data, update: { amountMinor: 99900, active: true } });
    expect(saved).toMatchObject({ amountMinor: 99900, active: true, currency: "USD" });
    expect(await db.rateCard.count({ where: { tenantId: a.id } })).toBe(1);
  });

  it("la base rechaza montos fuera de rango y monedas mal formadas", async () => {
    const base = { tenantId: b.id, customerAccountId: basicsB.customerId, serviceTypeId: basicsB.serviceTypeId };
    for (const amountMinor of [0, -5, 100_000_001]) {
      await expect(db.rateCard.create({ data: { ...base, amountMinor } }), String(amountMinor)).rejects.toBeTruthy();
    }
    for (const currency of ["usd", "US", "USDX", "12$"]) {
      await expect(db.rateCard.create({ data: { ...base, amountMinor: 100, currency } }), currency).rejects.toBeTruthy();
    }
    expect(await db.rateCard.count({ where: { tenantId: b.id } })).toBe(0);
  });

  it("las tarifas de un tenant no aparecen en otro", async () => {
    await db.rateCard.upsert({
      where: { tenantId_customerAccountId_serviceTypeId: { tenantId: b.id, customerAccountId: basicsB.customerId, serviceTypeId: basicsB.serviceTypeId } },
      create: { tenantId: b.id, customerAccountId: basicsB.customerId, serviceTypeId: basicsB.serviceTypeId, amountMinor: 5000 },
      update: {},
    });
    const forA = await getRateCards(a.id);
    const forB = await getRateCards(b.id);
    expect(forA.every((rate) => rate.tenantId === a.id)).toBe(true);
    expect(forB.map((rate) => rate.amountMinor)).toEqual([5000]);
  });
});

describe("«Listo para facturar» (BD real)", () => {
  it("clasifica viajes cerrados: listos, sin tarifa y facturados; los no cerrados no cuentan", async () => {
    const t = await createTestTenant(db);
    try {
      const basics = await createBasics(db, t.id);
      const other = await db.customerAccount.create({ data: { tenantId: t.id, code: "CLI-2", name: "Otro cliente" } });
      await db.rateCard.create({ data: { tenantId: t.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, amountMinor: 50000 } });
      const ready = await trip(t, basics, "CLOSED", "ZZ-READY");
      const billed = await trip(t, basics, "CLOSED", "ZZ-BILLED");
      await trip(t, basics, "DELIVERED", "ZZ-OPEN");
      await trip(t, basics, "EVIDENCE_APPROVED", "ZZ-APPROVED");
      const noRate = await db.trip.create({
        data: { tenantId: t.id, customerAccountId: other.id, serviceTypeId: basics.serviceTypeId, reference: "ZZ-NORATE", status: "CLOSED", origin: "A", destination: "B", scheduledAt: new Date() },
      });
      await db.tripBillingMark.create({ data: { tenantId: t.id, tripId: billed.id, amountMinor: 50000, invoiceRef: "F-001" } });

      const board = await getBillingBoard(t.id);
      expect(board.ready.map((x) => x.reference)).toEqual(["ZZ-READY"]);
      expect(board.ready[0]).toMatchObject({ id: ready.id, amountMinor: 50000, itbmsMinor: 3500, totalMinor: 53500, customerName: "Cliente base" });
      expect(board.missingRate.map((x) => x.id)).toEqual([noRate.id]);
      expect(board.billedCount).toBe(1);
      expect(board).toMatchObject({ readyCount: 1, readyTotalMinor: 50000, missingCount: 1, pageCount: 1 });
    } finally {
      await destroyTestTenant(db, t.id);
    }
  });

  it("el tablero de un tenant no ve viajes ni tarifas de otro", async () => {
    await trip(b, basicsB, "CLOSED", "ZZ-ONLY-B");
    const boardA = await getBillingBoard(a.id);
    expect([...boardA.ready, ...boardA.missingRate].some((x) => x.reference === "ZZ-ONLY-B")).toBe(false);
    const boardB = await getBillingBoard(b.id);
    expect(boardB.ready.map((x) => x.reference)).toContain("ZZ-ONLY-B");
  });

  it("una tarifa desactivada deja el viaje «sin tarifa»", async () => {
    const t = await createTestTenant(db);
    try {
      const basics = await createBasics(db, t.id);
      await db.rateCard.create({ data: { tenantId: t.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, amountMinor: 1000, active: false } });
      await trip(t, basics, "CLOSED", "ZZ-INACTIVE");
      const board = await getBillingBoard(t.id);
      expect(board.ready).toHaveLength(0);
      expect(board.missingRate.map((x) => x.reference)).toEqual(["ZZ-INACTIVE"]);
    } finally {
      await destroyTestTenant(db, t.id);
    }
  });

  it("la marca de facturado es única por viaje, congela el monto y cae con el viaje", async () => {
    const t = await createTestTenant(db);
    try {
      const basics = await createBasics(db, t.id);
      const closed = await trip(t, basics, "CLOSED");
      const data = { tenantId: t.id, tripId: closed.id, amountMinor: 1999 };
      await db.tripBillingMark.create({ data });
      await expect(db.tripBillingMark.create({ data })).rejects.toMatchObject({ code: "P2002" });
      await expect(db.tripBillingMark.create({ data: { ...data, tripId: (await trip(t, basics, "CLOSED")).id, amountMinor: 0 } })).rejects.toBeTruthy();
      await db.trip.delete({ where: { id: closed.id } });
      expect(await db.tripBillingMark.count({ where: { tripId: closed.id } })).toBe(0);
    } finally {
      await destroyTestTenant(db, t.id);
    }
  });
});
