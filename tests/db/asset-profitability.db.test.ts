import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getTenantProfitability } from "@/lib/server/finance-data";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Rentabilidad por conductor, vehículo y equipo con mantenimiento descontado (ADR-046) contra PostgreSQL real. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let seq = 0;

async function trip(
  tenant: TestTenant,
  basics: TenantBasics,
  refs: { driverId?: string; vehicleId?: string; equipmentId?: string },
  lines: { kind: "INGRESO" | "COSTO"; category: "TARIFA_BASE" | "COMBUSTIBLE"; amount: number }[],
) {
  const created = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: `ZZ-AP-${++seq}`,
      status: "DELIVERED",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date("2026-12-01T12:00:00Z"),
      ...refs,
    },
  });
  for (const line of lines) await db.tripFinancialEntry.create({ data: { tenantId: tenant.id, tripId: created.id, ...line } });
  return created;
}

const maintenance = (tenantId: string, assetType: "VEHICULO" | "EQUIPO", assetCode: string, cost: number | null, status: "COMPLETADO" | "PROGRAMADO" = "COMPLETADO") =>
  db.maintenanceOrder.create({
    data: { tenantId, assetType, assetCode, type: "CORRECTIVO", status, description: "Prueba", cost, completedAt: status === "COMPLETADO" ? new Date("2026-12-02T00:00:00Z") : null },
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

describe("rentabilidad por activo (BD real)", () => {
  it("dos conductores con el mismo nombre no se fusionan y se distinguen por código", async () => {
    const d1 = await db.driver.create({ data: { tenantId: a.id, code: "DRV-AP1", name: "Juan Pérez", license: "L1" } });
    const d2 = await db.driver.create({ data: { tenantId: a.id, code: "DRV-AP2", name: "Juan Pérez", license: "L2" } });
    await trip(a, basicsA, { driverId: d1.id }, [{ kind: "INGRESO", category: "TARIFA_BASE", amount: 1000 }]);
    await trip(a, basicsA, { driverId: d2.id }, [{ kind: "INGRESO", category: "TARIFA_BASE", amount: 400 }, { kind: "COSTO", category: "COMBUSTIBLE", amount: 100 }]);

    const { byDriver } = await getTenantProfitability(a.id);
    const juans = byDriver.filter((g) => g.label.startsWith("Juan Pérez"));
    expect(juans.map((g) => [g.label, g.count, g.summary.margin]).sort()).toEqual([
      ["Juan Pérez (DRV-AP1)", 1, 1000],
      ["Juan Pérez (DRV-AP2)", 1, 300],
    ]);
  });

  it("descuenta el mantenimiento completado del vehículo y del equipo, y ignora lo no completado o sin costo", async () => {
    const v = await db.vehicle.create({ data: { tenantId: a.id, code: "VH-AP1", plate: "AP-001", type: "Camión" } });
    const e = await db.equipment.create({ data: { tenantId: a.id, code: "EQ-AP1", type: "Chasis" } });
    await trip(a, basicsA, { vehicleId: v.id, equipmentId: e.id }, [{ kind: "INGRESO", category: "TARIFA_BASE", amount: 2000 }, { kind: "COSTO", category: "COMBUSTIBLE", amount: 500 }]);
    await maintenance(a.id, "VEHICULO", "vh-ap1", 300);
    await maintenance(a.id, "VEHICULO", "VH-AP1", 50.5);
    await maintenance(a.id, "VEHICULO", "VH-AP1", 999, "PROGRAMADO");
    await maintenance(a.id, "VEHICULO", "VH-AP1", null);
    await maintenance(a.id, "EQUIPO", "EQ-AP1", 200);
    await maintenance(a.id, "VEHICULO", "EQ-AP1", 777); // mismo código, otro tipo de activo: no cuenta para el equipo

    const { byVehicle, byEquipment } = await getTenantProfitability(a.id);
    const vehicle = byVehicle.find((r) => r.key === "VH-AP1")!;
    expect(vehicle).toMatchObject({ count: 1, maintenanceCost: 350.5 });
    expect(vehicle.summary.margin).toBe(1500);
    expect(vehicle.netMargin).toBe(1149.5);
    const equipment = byEquipment.find((r) => r.key === "EQ-AP1")!;
    expect(equipment).toMatchObject({ count: 1, maintenanceCost: 200, netMargin: 1300 });
    // Los viajes sin remolque no forman fila de equipo.
    expect(byEquipment.every((r) => r.key !== "—")).toBe(true);
  });

  it("un activo de la flota con mantenimiento y sin viajes aparece como costo puro; un código que no existe se marca", async () => {
    await db.vehicle.create({ data: { tenantId: a.id, code: "VH-AP-IDLE", plate: "AP-IDLE", type: "Camión" } });
    await maintenance(a.id, "VEHICULO", "VH-AP-IDLE", 120);
    await maintenance(a.id, "VEHICULO", " vh ap fantasma ", 80);
    const { byVehicle } = await getTenantProfitability(a.id);
    expect(byVehicle.find((r) => r.key === "VH-AP-IDLE")).toMatchObject({ count: 0, maintenanceCost: 120, netMargin: -120, unmatched: false });
    const ghost = byVehicle.find((r) => r.label === "vh ap fantasma");
    expect(ghost).toMatchObject({ count: 0, maintenanceCost: 80, unmatched: true });
    // Los activos que sí tienen viajes y están en la flota nunca se marcan.
    expect(byVehicle.filter((r) => r.count > 0).every((r) => !r.unmatched)).toBe(true);
  });

  it("la suma de mantenimiento no se trunca con muchas órdenes", async () => {
    const v = await db.vehicle.create({ data: { tenantId: a.id, code: "VH-AP-MUCHAS", plate: "AP-MANY", type: "Camión" } });
    await trip(a, basicsA, { vehicleId: v.id }, [{ kind: "INGRESO", category: "TARIFA_BASE", amount: 100_000 }]);
    await db.maintenanceOrder.createMany({
      data: Array.from({ length: 250 }, () => ({
        tenantId: a.id, assetType: "VEHICULO" as const, assetCode: "VH-AP-MUCHAS", type: "CORRECTIVO" as const,
        status: "COMPLETADO" as const, description: "Prueba", cost: 10, completedAt: new Date("2026-12-02T00:00:00Z"),
      })),
    });
    const { byVehicle } = await getTenantProfitability(a.id);
    expect(byVehicle.find((r) => r.key === "VH-AP-MUCHAS")).toMatchObject({ maintenanceCost: 2500, netMargin: 97_500 });
  });

  it("no mezcla datos entre tenants con los mismos códigos", async () => {
    const basicsB = await createBasics(db, b.id);
    const v = await db.vehicle.create({ data: { tenantId: b.id, code: "VH-AP1", plate: "AP-B01", type: "Camión" } });
    await trip(b, basicsB, { vehicleId: v.id }, [{ kind: "INGRESO", category: "TARIFA_BASE", amount: 50 }]);
    await maintenance(b.id, "VEHICULO", "VH-AP1", 10);

    const { byVehicle, total } = await getTenantProfitability(b.id);
    expect(byVehicle).toHaveLength(1);
    expect(byVehicle[0]).toMatchObject({ key: "VH-AP1", maintenanceCost: 10, netMargin: 40 });
    expect(total.revenue).toBe(50);
  });
});
