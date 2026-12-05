import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findBlockingOrderCodes, fixOrderCode, getBlockedAssets, getOrphanOrders, summarizeMaintenance } from "@/lib/server/maintenance-data";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Órdenes antiguas con código en texto libre (ADR-049) contra PostgreSQL real: la guarda las encuentra y las huérfanas se listan. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;

const order = (tenantId: string, assetType: "VEHICULO" | "EQUIPO", assetCode: string, extra: Record<string, unknown> = {}) =>
  db.maintenanceOrder.create({
    data: { tenantId, assetType, assetCode, type: "CORRECTIVO", status: "PROGRAMADO", description: `Prueba ${assetCode}`, blocksAsset: true, ...extra },
  });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  await db.vehicle.create({ data: { tenantId: a.id, code: "VH-LG1", plate: "LG-0001", type: "Camión" } });
  await db.vehicle.create({ data: { tenantId: a.id, code: "VH-LG2", plate: "LG-0002", type: "Camión" } });
  await db.equipment.create({ data: { tenantId: a.id, code: "EQ-LG1", type: "Remolque" } });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("órdenes antiguas con código libre (BD real)", () => {
  it("la guarda encuentra una orden escrita con otras mayúsculas o espacios", async () => {
    await order(a.id, "VEHICULO", " vh-lg1 ");
    expect(await findBlockingOrderCodes(a.id, "VH-LG1")).toEqual([" vh-lg1 "]);
    expect(await findBlockingOrderCodes(a.id, "VH-LG2")).toEqual([]);
  });

  it("distingue vehículo de equipo y solo cuenta el equipo cuando se asigna", async () => {
    await order(a.id, "EQUIPO", "eq-lg1");
    expect(await findBlockingOrderCodes(a.id, "VH-LG2", "EQ-LG1")).toEqual(["eq-lg1"]);
    expect(await findBlockingOrderCodes(a.id, "VH-LG2", null)).toEqual([]);
    // Un equipo con el mismo texto que un vehículo no bloquea al vehículo.
    expect(await findBlockingOrderCodes(a.id, "EQ-LG1")).toEqual([]);
  });

  it("ignora órdenes cerradas, canceladas o que no bloquean", async () => {
    await order(a.id, "VEHICULO", "VH-LG2", { status: "COMPLETADO" });
    await order(a.id, "VEHICULO", "VH-LG2", { status: "CANCELADO" });
    await order(a.id, "VEHICULO", "VH-LG2", { blocksAsset: false });
    expect(await findBlockingOrderCodes(a.id, "VH-LG2")).toEqual([]);
    await order(a.id, "VEHICULO", "vh-lg2", { status: "EN_PROGRESO" });
    expect(await findBlockingOrderCodes(a.id, "VH-LG2")).toEqual(["vh-lg2"]);
  });

  it("nunca mezcla tenants", async () => {
    await order(b.id, "VEHICULO", "VH-LG1");
    expect(await findBlockingOrderCodes(b.id, "VH-OTRO")).toEqual([]);
    expect(await findBlockingOrderCodes(b.id, "VH-LG1")).toEqual(["VH-LG1"]);
    // El set de bloqueados de A no contiene el código de B (ni al revés) y viene normalizado.
    expect([...(await getBlockedAssets(a.id))].sort()).toEqual(["EQUIPO:EQ-LG1", "VEHICULO:VH-LG1", "VEHICULO:VH-LG2"]);
    expect([...(await getBlockedAssets(b.id))]).toEqual(["VEHICULO:VH-LG1"]);
  });

  it("lista las órdenes huérfanas del tenant: inexistentes o por placa, no las de otras mayúsculas", async () => {
    await order(a.id, "VEHICULO", "VH-FANTASMA");
    await order(a.id, "VEHICULO", "lg-0002", { status: "COMPLETADO" }); // placa: la guarda no la encuentra
    await order(a.id, "EQUIPO", "VH-LG1"); // código de vehículo escrito como equipo
    const { total, rows } = await getOrphanOrders(a.id);
    expect(rows.map((r) => r.assetCode).sort()).toEqual(["VH-FANTASMA", "VH-LG1", "lg-0002"]);
    expect(total).toBe(3);
    // El otro tenant no tiene flota en este test: su orden es huérfana y no aparece en la lista de A.
    expect((await getOrphanOrders(b.id)).rows.map((r) => r.assetCode)).toEqual(["VH-LG1"]);
    expect((await getOrphanOrders(a.id, 1)).rows).toHaveLength(1);
  });
});

describe("corregir el código de una orden antigua (BD real)", () => {
  it("corrige una orden huérfana al código canónico y no cambia el tipo de activo", async () => {
    const orphan = await order(a.id, "VEHICULO", "VH-VIEJO-FIX");
    const result = await fixOrderCode(a.id, orphan.id, "vh-lg1");
    expect(result).toEqual({ ok: true, before: "VH-VIEJO-FIX", code: "VH-LG1" });
    expect(await db.maintenanceOrder.findUniqueOrThrow({ where: { id: orphan.id } })).toMatchObject({ assetCode: "VH-LG1", assetType: "VEHICULO" });
  });

  it("no reasigna una orden que ya apunta a la flota (aunque con otras mayúsculas)", async () => {
    const good = await order(a.id, "VEHICULO", "vh-lg2 ");
    const result = await fixOrderCode(a.id, good.id, "VH-LG1");
    expect(result).toMatchObject({ ok: false, reason: "not_orphan" });
    expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: good.id } })).assetCode).toBe("vh-lg2 ");
  });

  it("rechaza un código que no existe y un código de otro tipo de activo", async () => {
    const orphan = await order(a.id, "EQUIPO", "EQ-VIEJO-FIX");
    expect(await fixOrderCode(a.id, orphan.id, "VH-NO-EXISTE")).toMatchObject({ ok: false, reason: "invalid", field: true });
    // Un código de vehículo no sirve para una orden de equipo.
    expect(await fixOrderCode(a.id, orphan.id, "VH-LG1")).toMatchObject({ ok: false, reason: "invalid" });
    expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: orphan.id } })).assetCode).toBe("EQ-VIEJO-FIX");
  });

  it("nunca toca la orden de otro tenant (IDOR)", async () => {
    const theirs = await order(b.id, "VEHICULO", "VH-AJENO-FIX");
    expect(await fixOrderCode(a.id, theirs.id, "VH-LG1")).toMatchObject({ ok: false, reason: "not_found" });
    expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: theirs.id } })).assetCode).toBe("VH-AJENO-FIX");
  });

  it("si la orden cambió entre la lectura y la escritura no pisa el cambio", async () => {
    const racing = await order(a.id, "VEHICULO", "VH-CARRERA-FIX");
    const results = await Promise.all([fixOrderCode(a.id, racing.id, "VH-LG1"), fixOrderCode(a.id, racing.id, "VH-LG2")]);
    // Como mucho una gana; la otra, o no encuentra la orden huérfana o detecta el cambio. Nunca dos éxitos.
    expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(1);
    expect(["VH-LG1", "VH-LG2"]).toContain((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: racing.id } })).assetCode);
  });

  it("los conteos por activo no separan «vh-1» y «VH-1»", async () => {
    const rows = await db.maintenanceOrder.findMany({ where: { tenantId: a.id, assetType: "VEHICULO", assetCode: { in: ["VH-LG1", " vh-lg1 "] } } });
    expect(summarizeMaintenance(rows).blockedAssets).toBe(1);
  });
});
