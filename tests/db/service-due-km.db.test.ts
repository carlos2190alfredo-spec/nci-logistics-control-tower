import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getOdometerReadings, getServicesDue, getVehicleOdometers } from "@/lib/server/maintenance-data";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Aviso por km contra PostgreSQL real (ADR-053): lecturas de odómetro acotadas al tenant. */
const db = connectTestDb();
const tenants: TestTenant[] = [];
const NOW = new Date("2026-12-04T17:00:00Z");
const READ_AT = new Date("2026-12-01T12:00:00Z");

async function vehicle(tenantId: string, code: string, odometerKm: number | null) {
  return db.vehicle.create({
    data: { tenantId, code, plate: `PL-${code}`, type: "Tractomula", odometerKm, odometerAt: odometerKm === null ? null : READ_AT },
  });
}

async function kmOrder(tenantId: string, assetCode: string, nextServiceKm: number, extra: { assetType?: "VEHICULO" | "EQUIPO" } = {}) {
  return db.maintenanceOrder.create({
    data: {
      tenantId,
      assetType: extra.assetType ?? "VEHICULO",
      assetCode,
      type: "PREVENTIVO",
      status: "COMPLETADO",
      description: "Servicio de prueba",
      createdAt: new Date("2026-06-01T00:00:00Z"),
      completedAt: new Date("2026-06-02T00:00:00Z"),
      odometerKm: 100_000,
      nextServiceKm,
    },
  });
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
});

afterAll(async () => {
  for (const tenant of tenants) await destroyTestTenant(db, tenant.id);
  await db.$disconnect();
});

describe("aviso por km (BD real, ADR-053)", () => {
  it("avisa por km con la lectura guardada, ignora vehículos sin lectura y equipos", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await vehicle(t.id, "VH-CERCA", 109_500);
    await vehicle(t.id, "VH-PASADO", 111_000);
    await vehicle(t.id, "VH-LEJOS", 100_500);
    await vehicle(t.id, "VH-SINLECTURA", null);
    for (const code of ["VH-CERCA", "VH-PASADO", "VH-LEJOS", "VH-SINLECTURA"]) await kmOrder(t.id, code, 110_000);
    await db.equipment.create({ data: { tenantId: t.id, code: "EQ-1", type: "Chasis" } });
    await kmOrder(t.id, "EQ-1", 110_000, { assetType: "EQUIPO" });

    const due = await getServicesDue(t.id, NOW);
    expect(due.map((d) => `${d.assetCode}:${d.state}:${d.reason}:${d.kmLeft}`)).toEqual([
      "VH-PASADO:overdue:km:-1000",
      "VH-CERCA:due_soon:km:500",
    ]);
    expect(due[1]).toMatchObject({ currentKm: 109_500, odometerAt: READ_AT, daysLeft: null, dueAt: null });
  });

  it("la lectura de otra empresa con el mismo código nunca cuenta", async () => {
    const a = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    const b = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(a, b);
    await vehicle(a.id, "VH-SAME", null);
    await vehicle(b.id, "VH-SAME", 119_000); // pasado de km, pero es de OTRA empresa
    await kmOrder(a.id, "VH-SAME", 110_000);

    expect(await getServicesDue(a.id, NOW)).toEqual([]);
    expect((await getOdometerReadings(a.id)).size).toBe(0);
    expect((await getOdometerReadings(b.id)).get("VH-SAME")).toMatchObject({ km: 119_000 });
    expect((await getVehicleOdometers(a.id)).total).toBe(0);
  });

  it("la lectura se enlaza aunque la orden antigua tenga otras mayúsculas o espacios", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await vehicle(t.id, "VH-9", 109_950);
    await kmOrder(t.id, "  vh-9 ", 110_000);
    const due = await getServicesDue(t.id, NOW);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ kmLeft: 50, state: "due_soon" });
  });

  it("getVehicleOdometers lista solo vehículos con lectura, por código, y cuenta el total", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await vehicle(t.id, "VH-B", 2_000);
    await vehicle(t.id, "VH-A", 1_000);
    await vehicle(t.id, "VH-C", null);
    const result = await getVehicleOdometers(t.id, 1);
    expect(result.total).toBe(2);
    expect(result.rows.map((r) => r.code)).toEqual(["VH-A"]);
  });

  it("la columna acepta hasta 9 999 999 km y queda nula en vehículos nuevos", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    const fresh = await vehicle(t.id, "VH-NEW", null);
    expect(fresh.odometerKm).toBeNull();
    expect(fresh.odometerAt).toBeNull();
    const big = await vehicle(t.id, "VH-BIG", 9_999_999);
    expect(big.odometerKm).toBe(9_999_999);
  });

  it("dos vehículos cuyo código solo difiere en mayúsculas hacen ambigua la lectura: no se avisa por km", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await vehicle(t.id, "vh-1", 1);
    await vehicle(t.id, "VH-1", 109_999);
    await vehicle(t.id, "VH-2", 109_999);
    await kmOrder(t.id, "vh-1", 110_000);
    await kmOrder(t.id, "VH-2", 110_000);
    const readings = await getOdometerReadings(t.id);
    expect(readings.has("VH-1")).toBe(false);
    expect(readings.get("VH-2")).toMatchObject({ km: 109_999 });
    // Sin la lectura ambigua no se atribuye el km del otro vehículo: solo avisa el vehículo sin colisión.
    expect((await getServicesDue(t.id, NOW)).map((d) => d.assetCode)).toEqual(["VH-2"]);
  });

  it("una colisión con un vehículo SIN lectura también deja ambigua la lectura del otro", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await vehicle(t.id, "vh-7", null);
    await vehicle(t.id, "VH-7", 109_999);
    expect((await getOdometerReadings(t.id)).has("VH-7")).toBe(false);
  });
});

