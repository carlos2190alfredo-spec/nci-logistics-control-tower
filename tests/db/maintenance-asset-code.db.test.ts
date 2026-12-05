import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveFleetAssetCode } from "@/lib/fleet/asset-code";
import { findFleetAssetCandidates, getFleetAssetCodes } from "@/lib/server/maintenance-data";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Resolución del código de activo contra la flota (ADR-048) con PostgreSQL real: mayúsculas, placa y aislamiento. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  await db.vehicle.create({ data: { tenantId: a.id, code: "VH-AC1", plate: "AC-0001", type: "Camión" } });
  await db.equipment.create({ data: { tenantId: a.id, code: "EQ-AC1", type: "Remolque" } });
  // El otro tenant tiene códigos propios, incluido uno que A no tiene.
  await db.vehicle.create({ data: { tenantId: b.id, code: "VH-SOLO-B", plate: "BB-0001", type: "Camión" } });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("código de activo de mantenimiento contra la flota (BD real)", () => {
  it("encuentra el vehículo sin distinguir mayúsculas y devuelve el código canónico", async () => {
    const candidates = await findFleetAssetCandidates(a.id, "VEHICULO", "vh-ac1");
    expect(resolveFleetAssetCode("VEHICULO", "vh-ac1", candidates)).toEqual({ ok: true, code: "VH-AC1", viaPlate: false });
  });

  it("encuentra el vehículo por placa", async () => {
    const candidates = await findFleetAssetCandidates(a.id, "VEHICULO", "ac-0001");
    expect(resolveFleetAssetCode("VEHICULO", "ac-0001", candidates)).toEqual({ ok: true, code: "VH-AC1", viaPlate: true });
  });

  it("un equipo se busca solo entre equipos y un vehículo solo entre vehículos", async () => {
    expect(await findFleetAssetCandidates(a.id, "EQUIPO", "VH-AC1")).toEqual([]);
    expect(await findFleetAssetCandidates(a.id, "VEHICULO", "EQ-AC1")).toEqual([]);
    const equipment = await findFleetAssetCandidates(a.id, "EQUIPO", "eq-ac1");
    expect(resolveFleetAssetCode("EQUIPO", "eq-ac1", equipment)).toMatchObject({ ok: true, code: "EQ-AC1" });
  });

  it("un código inexistente no resuelve", async () => {
    const candidates = await findFleetAssetCandidates(a.id, "VEHICULO", "VH-NOPE");
    expect(resolveFleetAssetCode("VEHICULO", "VH-NOPE", candidates)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("nunca resuelve activos de otro tenant", async () => {
    // El código y la placa de B no existen para A.
    expect(await findFleetAssetCandidates(a.id, "VEHICULO", "VH-SOLO-B")).toEqual([]);
    expect(await findFleetAssetCandidates(a.id, "VEHICULO", "BB-0001")).toEqual([]);
    expect(await findFleetAssetCandidates(b.id, "VEHICULO", "VH-AC1")).toEqual([]);
    const codesA = await getFleetAssetCodes(a.id);
    expect(codesA).toEqual({ vehicles: ["VH-AC1"], equipment: ["EQ-AC1"] });
    expect((await getFleetAssetCodes(b.id)).vehicles).toEqual(["VH-SOLO-B"]);
  });
});
