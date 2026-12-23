import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Pendientes de la auditoría sobre aislamiento, permisos y topes (INT-06, SEG-06, SEG-07, AUTZ-04, AUTZ-07, DB-15 y
 * búsquedas con `%`/`_`). Base real y guardas de sesión reales.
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
const deferred = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void deferred.push(task),
}));
vi.mock("@/lib/server/mail", () => ({ sendMail: () => new Promise(() => undefined), describeMailError: () => ({ code: "x", message: "x" }) }));

import { buildTenantContext } from "@/lib/ai/context-builder";
import { getComplianceOverview, getTripsEligibility } from "@/lib/server/compliance-data";
import { getContainers, summarizeContainers } from "@/lib/server/container-data";
import { approveComplianceExceptionAction } from "@/lib/server/exception-actions";
import { idleActionResult } from "@/lib/server/action-result";
import { listVehicles } from "@/lib/server/fleet-data";
import { addFinancialEntryAction } from "@/lib/server/finance-actions";
import { getHazmatShipments, summarizeHazmat } from "@/lib/server/hazmat-data";
import { saveIntegrationConfigAction } from "@/lib/server/integration-actions";
import { deactivateMfaAction } from "@/lib/server/mfa-actions";
import { requestResetAction } from "@/lib/server/password-reset-actions";
import { hashPassword } from "@/lib/server/crypto";
import TenantDashboardPage from "@/app/t/[tenantSlug]/page";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let owner: Member;
let admin: Member;
let dispatcher: Member;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const failure = (promise: Promise<unknown>) => promise.then(() => "sin error", (error: Error) => error.message);

/** Todos los `href` escritos en un árbol de elementos sin dibujarlo. */
function hrefs(node: unknown, found: string[] = [], seen = new Set<unknown>()): string[] {
  if (!node || typeof node !== "object" || seen.has(node)) return found;
  seen.add(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "_owner") continue;
    if (key === "href" && typeof value === "string") found.push(value);
    else hrefs(value, found, seen);
  }
  return found;
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, tenant.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  admin = await createMember(db, tenant.id, "TENANT_ADMIN");
  dispatcher = await createMember(db, tenant.id, "DISPATCHER");
  await db.user.update({ where: { id: owner.userId }, data: { passwordHash: await hashPassword("otra-clave-larga") } });
});

afterAll(async () => {
  currentSession.token = "";
  await db.operationalAlert.deleteMany({ where: { dedupeKey: { startsWith: "zz-db-" } } });
  await db.rateLimitBucket.deleteMany({ where: { key: { contains: owner.userId } } }).catch(() => undefined);
  for (const id of [tenant.id, other.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner.userId, admin.userId, dispatcher.userId]);
  await db.$disconnect();
});

describe("contexto de la IA (INT-06)", () => {
  it("no usa alertas de otra empresa y cuenta las incidencias por conductor, no por viaje", async () => {
    await db.operationalAlert.create({
      data: { tenantId: other.id, severity: "P2", source: "test", title: "Alerta ajena", description: "x", dedupeKey: `zz-db-${other.id}`, occurrenceCount: 9, firstSeenAt: new Date(), lastSeenAt: new Date() },
    });
    const driver = await db.driver.create({ data: { tenantId: tenant.id, code: "PH-C1", name: "Conductora", license: "L" } });
    for (const n of [1, 2]) {
      const trip = await db.trip.create({
        data: { tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: `PH-${n}`, origin: "a", destination: "b", scheduledAt: new Date(), status: "IN_TRANSIT", driverId: driver.id },
      });
      await db.incident.create({ data: { tenantId: tenant.id, tripId: trip.id, category: "Retraso", internalDescription: "x", customerMessage: "x" } });
    }
    const context = await buildTenantContext(tenant.id);
    expect(context.system.recurringAlerts).toEqual([]);
    expect(context.drivers.driversWithIncidentsLast30d).toEqual([{ driverId: driver.id, name: "Conductora", count: 2 }]);
  });
});

describe("intentos sobre la cuenta (SEG-06, SEG-07)", () => {
  it("desactivar MFA deja de probar contraseñas tras varios intentos", async () => {
    actAs(owner);
    let last: unknown;
    for (let i = 0; i < 11; i += 1) last = await deactivateMfaAction(null, form({ password: "incorrecta", code: "000000" }));
    expect(last).toMatchObject({ error: expect.stringContaining("Demasiados intentos") });
  });

  it("pedir un restablecimiento no espera al servidor de correo", async () => {
    currentSession.token = "";
    const user = await db.user.findUniqueOrThrow({ where: { id: dispatcher.userId } });
    const outcome = await Promise.race([
      requestResetAction(null, form({ email: user.email })),
      new Promise((resolve) => setTimeout(() => resolve("esperando al correo"), 5_000)),
    ]);
    expect(outcome).toEqual({ done: true });
    expect(deferred).toHaveLength(1);
  });
});

describe("permisos (AUTZ-04, AUTZ-07)", () => {
  it("solo el propietario guarda integraciones", async () => {
    actAs(admin);
    expect(await failure(saveIntegrationConfigAction(tenant.slug, form({ connectorType: "WHATSAPP" })))).toContain("REDIRECT:");
  });

  it("con Cumplimiento apagado no se aprueban excepciones", async () => {
    await db.tenantFeature.upsert({
      where: { tenantId_key: { tenantId: tenant.id, key: "module.compliance" } },
      create: { tenantId: tenant.id, key: "module.compliance", enabled: false },
      update: { enabled: false },
    });
    actAs(owner);
    const outcome = await failure(
      approveComplianceExceptionAction(tenant.slug, idleActionResult, form({ gate: "COMPLIANCE", scope: "ASSET", targetKey: "X-1", justification: "motivo suficiente para la prueba" })),
    );
    await db.tenantFeature.delete({ where: { tenantId_key: { tenantId: tenant.id, key: "module.compliance" } } });
    expect(outcome).toBe("NOT_FOUND");
    expect(await db.complianceException.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("el despachador no ve cifras de cumplimiento en el resumen", async () => {
    const page = async (member: Member) => {
      actAs(member);
      return hrefs(await TenantDashboardPage({ params: Promise.resolve({ tenantSlug: tenant.slug }), searchParams: Promise.resolve({}) } as never));
    };
    expect(await page(owner)).toContain(`/t/${tenant.slug}/compliance`);
    expect(await page(dispatcher)).not.toContain(`/t/${tenant.slug}/compliance`);
  });
});

describe("búsquedas con comodines", () => {
  it("«_» y «%» se buscan como texto", async () => {
    await db.vehicle.create({ data: { tenantId: tenant.id, code: "PH-V1", plate: "PH-PL1", type: "CAMION" } });
    const page = { page: 1, pageSize: 20, skip: 0, take: 20, filters: {} };
    expect((await listVehicles(tenant.id, { ...page, search: "_" }, "activos")).total).toBe(0);
    expect((await listVehicles(tenant.id, { ...page, search: "%" }, "activos")).total).toBe(0);
    actAs(owner);
    const result = await addFinancialEntryAction(tenant.slug, idleActionResult, form({ tripReference: "PH-_", category: "PEAJE", amount: "1" }));
    expect(result).toMatchObject({ status: "error" });
  });
});

describe("cifras sobre todo, no sobre las primeras filas (DB-15)", () => {
  it("contenedores, combustible y cumplimiento cuentan más de mil", async () => {
    await db.container.createMany({
      data: Array.from({ length: 1_001 }, (_, i) => ({ tenantId: other.id, reference: `PH-CT-${i}`, operationType: "IMPORTACION" as const, size: "S40" as const, type: "SECO" as const, status: "SOLICITUD_RECIBIDA" as const })),
    });
    await db.hazmatShipment.createMany({
      data: Array.from({ length: 1_001 }, (_, i) => ({ tenantId: other.id, reference: `PH-HZ-${i}`, productName: "Diesel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES" as const })),
    });
    await db.complianceDocument.createMany({
      data: Array.from({ length: 2_000 }, (_, i) => ({ tenantId: other.id, entityType: "VEHICULO" as const, entityId: `OTRO-${i}`, documentType: "Placa", name: "Placa", status: "VIGENTE" as const })),
    });
    await db.complianceDocument.create({
      data: { tenantId: other.id, entityType: "VEHICULO", entityId: "ULTIMO", documentType: "Seguro", name: "Seguro", status: "VIGENTE", blocksDispatch: true, expiresAt: new Date("2020-01-01T00:00:00Z") },
    });
    expect(summarizeContainers(await getContainers(other.id)).total).toBe(1_001);
    expect(summarizeHazmat(await getHazmatShipments(other.id)).total).toBe(1_001);
    const overview = await getComplianceOverview(other.id);
    expect(Object.values(overview.counts).reduce((sum, n) => sum + n, 0)).toBe(2_001);
    const lights = await getTripsEligibility(other.id, [{ id: "t", driver: null, vehicle: { code: "ULTIMO", plate: "ZZ" } }]);
    expect(lights.get("t")).toBe("ROJO");
  }, 120_000);
});
