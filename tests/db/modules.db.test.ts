import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moduleFeatureKey, newTenantModuleFeatureRows, resolveEnabledModules } from "@/lib/modules";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Módulos opcionales por tenant contra PostgreSQL real (ADR-039). */
const db = connectTestDb();
const tenants: TestTenant[] = [];

async function enabledFor(tenantId: string) {
  const rows = await db.tenantFeature.findMany({ where: { tenantId, key: { startsWith: "module." } }, select: { key: true, enabled: true } });
  return resolveEnabledModules(rows);
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
});

afterAll(async () => {
  for (const tenant of tenants) await destroyTestTenant(db, tenant.id);
  await db.$disconnect();
});

describe("módulos opcionales (BD real)", () => {
  it("un tenant sin filas conserva los módulos que ya usaba; los de la Fase 3 nacen apagados", async () => {
    const tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(tenant);
    expect(await enabledFor(tenant.id)).toEqual(["containers", "hazmat", "maintenance", "compliance", "finance"]);
  });

  it("apagar y volver a encender es idempotente y respeta la unicidad (tenant, clave)", async () => {
    const tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(tenant);
    const key = moduleFeatureKey("hazmat");
    const where = { tenantId_key: { tenantId: tenant.id, key } };
    await db.tenantFeature.upsert({ where, update: { enabled: false }, create: { tenantId: tenant.id, key, enabled: false } });
    await db.tenantFeature.upsert({ where, update: { enabled: false }, create: { tenantId: tenant.id, key, enabled: false } });
    expect(await db.tenantFeature.count({ where: { tenantId: tenant.id, key } })).toBe(1);
    expect(await enabledFor(tenant.id)).not.toContain("hazmat");
    await db.tenantFeature.upsert({ where, update: { enabled: true }, create: { tenantId: tenant.id, key, enabled: true } });
    expect(await enabledFor(tenant.id)).toContain("hazmat");
  });

  it("un tenant nuevo con las filas iniciales nace sin módulos y no afecta a otro tenant", async () => {
    const fresh = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    const other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(fresh, other);
    await db.tenantFeature.createMany({ data: newTenantModuleFeatureRows().map((row) => ({ ...row, tenantId: fresh.id })) });
    expect(await enabledFor(fresh.id)).toEqual([]);
    expect(await enabledFor(other.id)).toEqual(["containers", "hazmat", "maintenance", "compliance", "finance"]);
  });

  it("los módulos no se mezclan con las funciones del plan (portal, driver_app…)", async () => {
    const tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(tenant);
    await db.tenantFeature.create({ data: { tenantId: tenant.id, key: "portal", enabled: false } });
    expect(await enabledFor(tenant.id)).toEqual(["containers", "hazmat", "maintenance", "compliance", "finance"]);
  });
});
