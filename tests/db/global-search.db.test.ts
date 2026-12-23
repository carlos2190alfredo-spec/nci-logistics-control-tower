import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { searchTenantRecords } from "@/lib/server/global-search";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Búsqueda global (ADR-056) contra PostgreSQL real: aislamiento por tenant y por permiso del rol. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;

const viewer = (t: TestTenant, role: Parameters<typeof searchTenantRecords>[0]["role"]) => ({ tenantId: t.id, tenantSlug: t.slug, role });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  for (const [t, basics, suffix] of [[a, basicsA, "A"], [b, basicsB, "B"]] as const) {
    await db.trip.create({
      data: {
        tenantId: t.id,
        customerAccountId: basics.customerId,
        serviceTypeId: basics.serviceTypeId,
        reference: `ZZ-SRCH-${suffix}-0001`,
        status: "ASSIGNED",
        origin: "Colón",
        destination: "Balboa",
        scheduledAt: new Date("2026-12-01T12:00:00Z"),
      },
    });
    await db.trip.create({
      data: {
        tenantId: t.id,
        customerAccountId: basics.customerId,
        serviceTypeId: basics.serviceTypeId,
        reference: `ZZ-SRCH-${suffix}-0002`,
        status: "CLOSED",
        origin: "Colón",
        destination: "Balboa",
        scheduledAt: new Date("2026-11-01T12:00:00Z"),
      },
    });
    await db.vehicle.create({ data: { tenantId: t.id, code: `ZZSRCH-VH-${suffix}`, plate: `ZZS-${suffix}`, type: "Camión" } });
    await db.equipment.create({ data: { tenantId: t.id, code: `ZZSRCH-EQ-${suffix}`, type: "Chasis" } });
    await db.driver.create({ data: { tenantId: t.id, code: `ZZSRCH-DR-${suffix}`, name: `Conductor Búsqueda ${suffix}`, license: `L-${suffix}` } });
  }
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("búsqueda global (BD real)", () => {
  it("el propietario encuentra viajes, vehículos, equipos y conductores de su tenant", async () => {
    const hits = await searchTenantRecords(viewer(a, "TENANT_OWNER"), "ZZSRCH");
    expect(hits.map((h) => h.kind).sort()).toEqual(["driver", "equipment", "vehicle"]);
    const trips = await searchTenantRecords(viewer(a, "TENANT_OWNER"), "ZZ-SRCH-A");
    expect(trips.map((h) => h.title).sort()).toEqual(["ZZ-SRCH-A-0001", "ZZ-SRCH-A-0002"]);
  });

  it("nunca devuelve datos de otro tenant, aunque coincidan con el texto", async () => {
    const foreignIds = new Set([
      ...(await db.trip.findMany({ where: { tenantId: b.id }, select: { id: true } })).map((r) => r.id),
      ...(await db.vehicle.findMany({ where: { tenantId: b.id }, select: { id: true } })).map((r) => r.id),
      ...(await db.equipment.findMany({ where: { tenantId: b.id }, select: { id: true } })).map((r) => r.id),
      ...(await db.driver.findMany({ where: { tenantId: b.id }, select: { id: true } })).map((r) => r.id),
      ...(await db.customerAccount.findMany({ where: { tenantId: b.id }, select: { id: true } })).map((r) => r.id),
    ]);
    expect(foreignIds.size).toBeGreaterThan(0);
    const all = await searchTenantRecords(viewer(a, "TENANT_OWNER"), "ZZ");
    expect(all.length).toBeGreaterThan(0);
    for (const hit of all) {
      expect(foreignIds.has(hit.id)).toBe(false);
      expect(hit.href.startsWith(`/t/${a.slug}/`)).toBe(true);
    }
    // El texto exacto de un registro del otro tenant no devuelve nada desde este.
    expect(await searchTenantRecords(viewer(a, "TENANT_OWNER"), "ZZ-SRCH-B")).toEqual([]);
    expect(await searchTenantRecords(viewer(a, "TENANT_OWNER"), "ZZSRCH-VH-B")).toEqual([]);
  });

  it("un viaje cerrado lleva al historial y uno activo a su tarjeta", async () => {
    const hits = await searchTenantRecords(viewer(a, "TENANT_OWNER"), "ZZ-SRCH-A");
    const closed = hits.find((h) => h.title.endsWith("0002"))!;
    const active = hits.find((h) => h.title.endsWith("0001"))!;
    expect(closed.href).toBe(`/t/${a.slug}/history?q=${encodeURIComponent(closed.title)}`);
    expect(active.href).toMatch(new RegExp(`^/t/${a.slug}/trips\\?viaje=([0-9a-f-]+)#trip-\\1$`));
  });

  it("el despachador no ve conductores (como en el menú) y el conductor no ve nada", async () => {
    const dispatcher = await searchTenantRecords(viewer(a, "DISPATCHER"), "ZZSRCH");
    expect(dispatcher.map((h) => h.kind)).not.toContain("driver");
    expect(dispatcher.map((h) => h.kind)).toContain("vehicle");
    expect(await searchTenantRecords(viewer(a, "DRIVER"), "ZZ-SRCH")).toEqual([]);
  });

  it("un texto demasiado corto no consulta nada y los comodines de LIKE no se comportan como comodines", async () => {
    expect(await searchTenantRecords(viewer(a, "TENANT_OWNER"), "Z")).toEqual([]);
    expect(await searchTenantRecords(viewer(a, "TENANT_OWNER"), "%%")).toEqual([]);
    expect(await searchTenantRecords(viewer(a, "TENANT_OWNER"), "_Z")).toEqual([]);
  });
});
