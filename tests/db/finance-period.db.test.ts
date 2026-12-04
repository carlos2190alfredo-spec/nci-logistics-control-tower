import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTenantProfitability } from "@/lib/server/finance-data";
import { resolvePeriod } from "@/lib/finance/period";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Periodo de la rentabilidad (ADR-047) contra PostgreSQL real: bordes del día de Panamá, mantenimiento y tenants. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
const vehicleCode = "VH-PER";
let seq = 0;

// 2026-12-04 12:00 en Panamá.
const NOW = new Date("2026-12-04T17:00:00Z");

async function trip(tenant: TestTenant, basics: TenantBasics, scheduledAt: Date, revenue: number, vehicleId?: string) {
  const created = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: `ZZ-PER-${++seq}`,
      status: "DELIVERED",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt,
      ...(vehicleId ? { vehicleId } : {}),
    },
  });
  await db.tripFinancialEntry.create({ data: { tenantId: tenant.id, tripId: created.id, kind: "INGRESO", category: "TARIFA_BASE", amount: revenue } });
  return created;
}

const maintenance = (tenantId: string, cost: number, completedAt: Date | null, status: "COMPLETADO" | "PROGRAMADO" = "COMPLETADO") =>
  db.maintenanceOrder.create({
    data: { tenantId, assetType: "VEHICULO", assetCode: vehicleCode, type: "CORRECTIVO", status, description: "Prueba", cost, completedAt },
  });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  basicsA = await createBasics(db, a.id);
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("rentabilidad por periodo (BD real)", () => {
  it("los viajes se filtran por fecha programada con los bordes del día de Panamá", async () => {
    // Noviembre/diciembre/enero según la hora de pared de Panamá (UTC-5).
    await trip(a, basicsA, new Date("2026-12-01T04:59:59Z"), 1); // 30 nov 23:59:59 → noviembre
    await trip(a, basicsA, new Date("2026-12-01T05:00:00Z"), 10); // 1 dic 00:00:00 → diciembre (inicio inclusivo)
    await trip(a, basicsA, new Date("2026-12-15T12:00:00Z"), 100); // diciembre
    await trip(a, basicsA, new Date("2027-01-01T04:59:59Z"), 1000); // 31 dic 23:59:59 → diciembre
    await trip(a, basicsA, new Date("2027-01-01T05:00:00Z"), 10_000); // 1 ene → enero (fin exclusivo)

    const december = await getTenantProfitability(a.id, resolvePeriod({ periodo: "mes" }, NOW));
    expect(december.total.revenue).toBe(1110);
    expect(december.trips).toHaveLength(3);

    const all = await getTenantProfitability(a.id);
    expect(all.total.revenue).toBe(11_111);
    // Un periodo sin límites equivale a no pasar periodo.
    expect((await getTenantProfitability(a.id, resolvePeriod({}, NOW))).total.revenue).toBe(11_111);
    expect((await getTenantProfitability(a.id, { from: null, toExclusive: null })).total.revenue).toBe(11_111);

    const november = await getTenantProfitability(a.id, resolvePeriod({ periodo: "mes_anterior" }, NOW));
    expect(november.total.revenue).toBe(1);
  });

  it("un rango personalizado incluye el último día completo y excluye el siguiente", async () => {
    const custom = resolvePeriod({ periodo: "personalizado", desde: "2026-12-15", hasta: "2026-12-15" }, NOW);
    const result = await getTenantProfitability(a.id, custom);
    expect(result.total.revenue).toBe(100);
    const empty = await getTenantProfitability(a.id, resolvePeriod({ periodo: "personalizado", desde: "2026-12-16", hasta: "2026-12-20" }, NOW));
    expect(empty.trips).toEqual([]);
    expect(empty.total.revenue).toBe(0);
  });

  it("el mantenimiento se filtra por fecha de finalización y no por la de creación", async () => {
    const vehicle = await db.vehicle.create({ data: { tenantId: a.id, code: vehicleCode, plate: "PER-001", type: "Camión" } });
    await trip(a, basicsA, new Date("2026-12-20T12:00:00Z"), 500, vehicle.id);
    await maintenance(a.id, 40, new Date("2026-12-10T12:00:00Z")); // diciembre
    await maintenance(a.id, 7, new Date("2026-11-10T12:00:00Z")); // noviembre
    await maintenance(a.id, 900, null, "PROGRAMADO"); // sin completar: nunca cuenta

    const december = await getTenantProfitability(a.id, resolvePeriod({ periodo: "mes" }, NOW));
    expect(december.byVehicle.find((r) => r.key === vehicleCode)).toMatchObject({ maintenanceCost: 40, netMargin: 460 });
    const november = await getTenantProfitability(a.id, resolvePeriod({ periodo: "mes_anterior" }, NOW));
    // En noviembre el vehículo no tuvo viajes, solo mantenimiento: aparece como costo puro (el código sí está en la flota).
    expect(november.byVehicle.find((r) => r.key === vehicleCode)).toMatchObject({ count: 0, maintenanceCost: 7, unmatched: false });
    const all = await getTenantProfitability(a.id);
    expect(all.byVehicle.find((r) => r.key === vehicleCode)).toMatchObject({ maintenanceCost: 47 });
  });

  it("el periodo nunca cruza tenants", async () => {
    const basicsB = await createBasics(db, b.id);
    await trip(b, basicsB, new Date("2026-12-15T12:00:00Z"), 7);
    const december = resolvePeriod({ periodo: "mes" }, NOW);
    expect((await getTenantProfitability(b.id, december)).total.revenue).toBe(7);
    // El tenant A conserva lo suyo y no recibe lo de B (1610 = 1110 de los viajes de diciembre + 500 del vehículo; sin los 7 de B).
    const resultA = await getTenantProfitability(a.id, december);
    expect(resultA.total.revenue).toBe(1610);
    const idsB = new Set((await getTenantProfitability(b.id, december)).trips.map((t) => t.tripId));
    expect(resultA.trips.some((t) => idsB.has(t.tripId))).toBe(false);
  });
});
