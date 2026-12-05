import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTenantProfitability, MAX_PROFITABILITY_LINES } from "@/lib/server/finance-data";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Lectura por páginas y recorte de la rentabilidad (ADR-050) contra PostgreSQL real, con topes pequeños inyectados. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;

// 5 viajes × 2 líneas (ingreso 100 y costo 30) = 10 líneas, margen 70 por viaje.
const TRIPS = 5;
const LINES = TRIPS * 2;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  for (let i = 0; i < TRIPS; i += 1) {
    const created = await db.trip.create({
      data: {
        tenantId: a.id, customerAccountId: basicsA.customerId, serviceTypeId: basicsA.serviceTypeId, reference: `ZZ-CAP-${i}`,
        status: "DELIVERED", origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-12-01T17:00:00Z"),
      },
    });
    await db.tripFinancialEntry.createMany({
      data: [
        { tenantId: a.id, tripId: created.id, kind: "INGRESO", category: "TARIFA_BASE", amount: 100 },
        { tenantId: a.id, tripId: created.id, kind: "COSTO", category: "COMBUSTIBLE", amount: 30 },
      ],
    });
  }
  // Otro tenant con muchas líneas: no debe ocupar el tope de A ni aparecer en sus cifras.
  const other = await db.trip.create({
    data: {
      tenantId: b.id, customerAccountId: basicsB.customerId, serviceTypeId: basicsB.serviceTypeId, reference: "ZZ-CAP-B",
      status: "DELIVERED", origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-12-01T17:00:00Z"),
    },
  });
  await db.tripFinancialEntry.createMany({
    data: Array.from({ length: 30 }, () => ({ tenantId: b.id, tripId: other.id, kind: "INGRESO" as const, category: "TARIFA_BASE", amount: 1 })),
  });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("tope y páginas de líneas financieras (BD real)", () => {
  it("el tope por defecto es amplio y una consulta normal no se recorta", async () => {
    expect(MAX_PROFITABILITY_LINES).toBeGreaterThanOrEqual(50_000);
    const result = await getTenantProfitability(a.id);
    expect(result.truncated).toBe(false);
    expect(result.total).toMatchObject({ revenue: 500, cost: 150, margin: 350 });
    expect(result.trips).toHaveLength(TRIPS);
  });

  it("leer por páginas pequeñas da exactamente las mismas cifras que de una sola vez", async () => {
    for (const pageSize of [1, 2, 3, LINES - 1, LINES, LINES + 1, 1000]) {
      const paged = await getTenantProfitability(a.id, undefined, { pageSize });
      expect(paged.truncated, `pageSize ${pageSize}`).toBe(false);
      expect(paged.total, `pageSize ${pageSize}`).toMatchObject({ revenue: 500, cost: 150, margin: 350 });
      expect(paged.trips, `pageSize ${pageSize}`).toHaveLength(TRIPS);
    }
  });

  it("justo en el tope no hay recorte; una línea más sí", async () => {
    const exact = await getTenantProfitability(a.id, undefined, { maxLines: LINES, pageSize: 3 });
    expect(exact.truncated).toBe(false);
    expect(exact.total.revenue).toBe(500);
    const over = await getTenantProfitability(a.id, undefined, { maxLines: LINES - 1, pageSize: 3 });
    expect(over.truncated).toBe(true);
  });

  it("recortado nunca supera el tope y no inventa ni duplica líneas", async () => {
    for (const [maxLines, pageSize] of [[1, 1], [3, 2], [7, 3], [9, 100]] as const) {
      const cut = await getTenantProfitability(a.id, undefined, { maxLines, pageSize });
      expect(cut.truncated, `${maxLines}/${pageSize}`).toBe(true);
      // Cada línea es un ingreso de 100 o un costo de 30: ingresos/100 + costos/30 = líneas leídas, exactas (sin
      // duplicar ni perder ninguna al paginar).
      expect(cut.total.revenue / 100 + cut.total.cost / 30, `${maxLines}/${pageSize}`).toBe(maxLines);
    }
  });

  it("opciones absurdas se corrigen en vez de fallar o dar vueltas", async () => {
    const result = await getTenantProfitability(a.id, undefined, { maxLines: 0, pageSize: -5 });
    expect(result.truncated).toBe(true);
    expect(result.total.revenue / 100 + result.total.cost / 30).toBe(1);
  });

  it("los viajes con el mismo margen salen en un orden estable por referencia", async () => {
    const refs = (await getTenantProfitability(a.id, undefined, { pageSize: 3 })).trips.map((t) => t.reference);
    expect(refs).toEqual(["ZZ-CAP-0", "ZZ-CAP-1", "ZZ-CAP-2", "ZZ-CAP-3", "ZZ-CAP-4"]);
  });

  it("las líneas de otro tenant no ocupan el tope ni entran en las cifras", async () => {
    const result = await getTenantProfitability(b.id, undefined, { maxLines: 30 });
    expect(result.truncated).toBe(false);
    expect(result.total.revenue).toBe(30);
    expect((await getTenantProfitability(a.id, undefined, { maxLines: LINES })).total.revenue).toBe(500);
  });
});
