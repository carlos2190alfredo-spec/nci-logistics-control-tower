import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, markIdentityVerified, type Member } from "./helpers/session";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type PlanCode,
  type TestTenant,
} from "./helpers/tenants";

/** Funciones según el plan (AUTZ-06, ADR-084) contra la base real, con las guardas y sesiones de verdad. */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));

import { GET as compliancePdf } from "@/app/api/t/[tenantSlug]/compliance/report.pdf/route";
import { GET as financePdf } from "@/app/api/t/[tenantSlug]/finance/report.pdf/route";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { idleActionResult } from "@/lib/server/action-result";
import { createServiceRequestAction } from "@/lib/server/actions";
import { createInvitation } from "@/lib/server/invitation-actions";
import { setTenantModuleAction } from "@/lib/server/module-actions";
import { getEnabledModules, getModuleAccess } from "@/lib/server/modules";
import { getPlanAccess, planGrantKey, PLAN_FEATURES, PLAN_LIMIT_WAIVERS } from "@/lib/server/plan-features";
import { processSyncActionBatch } from "@/lib/server/sync-actions/processor";
import { createDriverAction, createTenantUserAction, toggleMembershipAction, updateDriverAction } from "@/lib/server/tenant-user-actions";

const db = connectTestDb();
const tenants: TestTenant[] = [];
const userIds: string[] = [];

type Fixture = { tenant: TestTenant; owner: Member };

/** Empresa con propietario, sin filas de módulos: como las que existían antes de los módulos opcionales. */
async function company(planCode: PlanCode): Promise<Fixture> {
  const tenant = await createTestTenant(db, { planCode });
  tenants.push(tenant);
  const owner = await createMember(db, tenant.id, "TENANT_OWNER");
  userIds.push(owner.userId);
  return { tenant, owner };
}

async function seedDrivers(tenantId: string, count: number) {
  await db.driver.createMany({
    data: Array.from({ length: count }, (_, i) => ({ tenantId, code: `PL-${i + 1}`, name: `Conductor ${i + 1}`, license: `L-${i + 1}` })),
  });
}

/** Deja la empresa con `count` membresías activas en total. */
async function fillSeats(tenantId: string, count: number) {
  const current = await db.tenantMembership.count({ where: { tenantId, active: true } });
  for (let i = current; i < count; i += 1) {
    const user = await createTestUser(db, "asiento");
    userIds.push(user.id);
    await db.tenantMembership.create({ data: { tenantId, userId: user.id, role: "DISPATCHER" } });
  }
}

async function grant(tenantId: string, names: readonly (typeof PLAN_FEATURES[number] | typeof PLAN_LIMIT_WAIVERS[number])[]) {
  await db.tenantFeature.createMany({ data: names.map((name) => ({ tenantId, key: planGrantKey(name), enabled: true })) });
}

async function setPlan(tenantId: string, code: PlanCode) {
  const plan = await db.tenantPlan.findUniqueOrThrow({ where: { code } });
  await db.tenant.update({ where: { id: tenantId }, data: { planId: plan.id } });
}

function driverForm(code: string) {
  const data = new FormData();
  data.set("name", "Conductor nuevo");
  data.set("code", code);
  data.set("license", "LIC-NEW");
  return data;
}

function userForm(email: string) {
  const data = new FormData();
  data.set("name", "Persona nueva");
  data.set("email", email);
  data.set("role", "DISPATCHER");
  return data;
}

function pdf(route: typeof financePdf, slug: string, name: string) {
  return route(new Request(`http://localhost/api/t/${slug}/${name}/report.pdf`), { params: Promise.resolve({ tenantSlug: slug }) });
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
});

afterAll(async () => {
  currentSession.token = "";
  for (const tenant of tenants) await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("Starter sin concesiones", () => {
  it("los reportes PDF se rechazan con 403 y el motivo; al pasar a Professional funcionan sin volver a entrar", async () => {
    const { tenant, owner } = await company("STARTER");
    actAs(owner);
    for (const [route, name] of [[financePdf, "finance"], [compliancePdf, "compliance"]] as const) {
      const denied = await pdf(route, tenant.slug, name);
      expect(denied.status, name).toBe(403);
      expect(await denied.text()).toContain("Reportes PDF: no incluido en su plan");
    }
    await setPlan(tenant.id, "PROFESSIONAL");
    for (const [route, name] of [[financePdf, "finance"], [compliancePdf, "compliance"]] as const) {
      expect((await pdf(route, tenant.slug, name)).status, name).toBe(200);
    }
    await setPlan(tenant.id, "STARTER");
    expect((await pdf(financePdf, tenant.slug, "finance")).status).toBe(403);
  });

  it("no tiene rentabilidad, contenedores, carga peligrosa ni seguimiento, y no puede encender esos módulos", async () => {
    const { tenant, owner } = await company("STARTER");
    expect(await getEnabledModules(tenant.id)).toEqual(["maintenance", "compliance"]);
    expect((await getModuleAccess(tenant.id)).notInPlan).toEqual(["containers", "hazmat", "finance", "tracking", "driver_position"]);

    actAs(owner);
    const form = new FormData();
    form.set("module", "containers");
    form.set("enabled", "true");
    expect(await setTenantModuleAction(tenant.slug, idleActionResult, form)).toMatchObject({
      status: "error",
      message: "No se puede activar: ese módulo no está incluido en su plan.",
    });
    expect(await db.tenantFeature.count({ where: { tenantId: tenant.id } })).toBe(0);

    await setPlan(tenant.id, "PROFESSIONAL");
    expect(await getEnabledModules(tenant.id)).toEqual(["containers", "hazmat", "maintenance", "compliance", "finance"]);
  });

  it("con 10 conductores no admite otro: ni por el formulario, ni desde la cola, ni reactivando", async () => {
    const { tenant, owner } = await company("STARTER");
    await seedDrivers(tenant.id, 10);
    actAs(owner);

    await expect(createDriverAction(tenant.slug, driverForm("EXTRA"))).rejects.toThrow(`REDIRECT:/t/${tenant.slug}/admin/drivers/new?error=limite`);

    const [queued] = await processSyncActionBatch(
      { userId: owner.userId, userName: "Propietario", tenantId: tenant.id, tenantSlug: tenant.slug, role: "TENANT_OWNER" },
      [{
        schemaVersion: 1,
        idempotencyKey: randomUUID(),
        clientQueuedAt: new Date().toISOString(),
        localSequence: 1,
        tenantSlug: tenant.slug,
        actionId: "driver.create",
        formData: { name: "Cola", code: "COLA", license: "L-C" },
      }],
    );
    expect(queued).toMatchObject({ status: "REJECTED", retryable: false, errorCode: "PLAN_LIMIT" });
    expect(await db.driver.count({ where: { tenantId: tenant.id } })).toBe(10);

    // Uno inactivo no ocupa cupo; reactivarlo con el cupo lleno, sí.
    const idle = await db.driver.create({ data: { tenantId: tenant.id, code: "BAJA", name: "De baja", license: "L-B", status: "INACTIVE" } });
    const edit = new FormData();
    edit.set("name", idle.name);
    edit.set("code", idle.code);
    edit.set("license", idle.license);
    edit.set("status", "AVAILABLE");
    expect(await updateDriverAction(tenant.slug, idle.id, idleActionResult, edit)).toMatchObject({ status: "error" });
    expect((await db.driver.findUniqueOrThrow({ where: { id: idle.id } })).status).toBe("INACTIVE");
  });

  it("con 12 usuarios no admite otro: ni creándolo, ni invitándolo, ni reactivando", async () => {
    const { tenant, owner } = await company("STARTER");
    await fillSeats(tenant.id, 12);
    actAs(owner);

    const email = `nuevo-${tenant.slug}@zz-db.local`;
    expect(await createTenantUserAction(tenant.slug, idleActionResult, userForm(email))).toMatchObject({
      status: "error",
      message: expect.stringContaining("permite hasta 12 usuarios"),
    });
    expect(await db.user.count({ where: { email } })).toBe(0);

    expect(await createInvitation(tenant.slug, `invitado-${tenant.slug}@zz-db.local`, "DISPATCHER")).toMatchObject({ ok: false, code: "PLAN_LIMIT" });
    expect(await db.userInvitation.count({ where: { tenantId: tenant.id } })).toBe(0);

    const off = await createTestUser(db, "baja");
    userIds.push(off.id);
    const membership = await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: off.id, role: "DISPATCHER", active: false } });
    const toggle = new FormData();
    toggle.set("tenantSlug", tenant.slug);
    toggle.set("membershipId", membership.id);
    expect(await toggleMembershipAction(idleActionResult, toggle)).toMatchObject({
      status: "error",
      message: expect.stringContaining("permite hasta 12 usuarios"),
    });
    expect((await db.tenantMembership.findUniqueOrThrow({ where: { id: membership.id } })).active).toBe(false);
  });

  it("una invitación pendiente reserva su cupo", async () => {
    const { tenant, owner } = await company("STARTER");
    await fillSeats(tenant.id, 11);
    await db.userInvitation.create({
      data: {
        tenantId: tenant.id,
        email: `pendiente-${tenant.slug}@zz-db.local`,
        role: "DISPATCHER",
        tokenHash: randomBytes(16).toString("hex"),
        invitedById: owner.userId,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    actAs(owner);
    expect(await createInvitation(tenant.slug, `otra-${tenant.slug}@zz-db.local`, "DISPATCHER")).toMatchObject({
      ok: false,
      code: "PLAN_LIMIT",
      message: expect.stringContaining("contando 1 invitación pendiente"),
    });
  });
});

describe("lo que conserva todo", () => {
  it.each([
    ["una empresa de demostración", async (tenantId: string) => void (await db.tenant.update({ where: { id: tenantId }, data: { isDemo: true } }))],
    ["una empresa con concesiones", (tenantId: string) => grant(tenantId, [...PLAN_FEATURES, ...PLAN_LIMIT_WAIVERS])],
  ])("%s en Starter tiene funciones, módulos, reportes y conductores sin tope", async (_name, prepare) => {
    const { tenant, owner } = await company("STARTER");
    await prepare(tenant.id);
    await seedDrivers(tenant.id, 10);
    const access = await getPlanAccess(tenant.id);
    expect(PLAN_FEATURES.every((feature) => access.has(feature))).toBe(true);
    expect(await getEnabledModules(tenant.id)).toEqual(["containers", "hazmat", "maintenance", "compliance", "finance"]);
    actAs(owner);
    expect((await pdf(financePdf, tenant.slug, "finance")).status).toBe(200);
    await expect(createDriverAction(tenant.slug, driverForm("EXTRA"))).rejects.toThrow(`REDIRECT:/t/${tenant.slug}/admin/drivers`);
    expect(await db.driver.count({ where: { tenantId: tenant.id } })).toBe(11);
  });

  it("la migración concede todo a las empresas que ya existen y apaga los reportes de Starter", async () => {
    const { tenant } = await company("STARTER");
    const sql = readFileSync(resolve("prisma/migrations/20261226000000_plan_features/migration.sql"), "utf8")
      .split("\n")
      .filter((line) => !line.startsWith("--"))
      .join("\n");
    const statements = sql.split(";").map((statement) => statement.trim()).filter(Boolean);
    expect(statements).toHaveLength(2);

    class Rollback extends Error {}
    await expect(
      db.$transaction(
        async (tx) => {
          for (const statement of statements) await tx.$executeRawUnsafe(statement);
          const access = await getPlanAccess(tenant.id, tx);
          expect(PLAN_FEATURES.every((feature) => access.has(feature))).toBe(true);
          expect(PLAN_LIMIT_WAIVERS.every((limit) => access.waives(limit))).toBe(true);
          expect((await tx.tenantPlan.findUniqueOrThrow({ where: { code: "STARTER" } })).reportsEnabled).toBe(false);
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  });
});

describe("funciones que hoy incluyen todos los planes, apagadas en la fila del plan", () => {
  // Cambia la fila ENTERPRISE de la base LOCAL y la restaura: los archivos de esta suite corren uno tras otro.
  async function withoutOnEnterprise<T>(data: { portalEnabled?: boolean; notificationsEnabled?: boolean }, run: () => Promise<T>) {
    const before = await db.tenantPlan.findUniqueOrThrow({ where: { code: "ENTERPRISE" } });
    await db.tenantPlan.update({ where: { code: "ENTERPRISE" }, data });
    try {
      return await run();
    } finally {
      await db.tenantPlan.update({
        where: { code: "ENTERPRISE" },
        data: { portalEnabled: before.portalEnabled, notificationsEnabled: before.notificationsEnabled },
      });
    }
  }

  it("sin avisos en el plan no se registra ni se envía ninguno", async () => {
    const { tenant } = await company("ENTERPRISE");
    const input = { tenantId: tenant.id, channel: "PORTAL" as const, recipient: "operations", subject: "Aviso", body: "Texto" };
    await withoutOnEnterprise({ notificationsEnabled: false }, async () => {
      expect(await sendLocalNotification(input)).toBeNull();
    });
    expect(await db.notificationDelivery.count({ where: { tenantId: tenant.id } })).toBe(0);
    await sendLocalNotification(input);
    expect(await db.notificationDelivery.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("sin portal en el plan el cliente no puede crear solicitudes", async () => {
    const { tenant } = await company("ENTERPRISE");
    const basics = await createBasics(db, tenant.id);
    const user = await createTestUser(db, "cliente");
    userIds.push(user.id);
    await db.customerMembership.create({ data: { tenantId: tenant.id, customerAccountId: basics.customerId, userId: user.id, role: "CUSTOMER_ADMIN" } });
    const token = randomBytes(24).toString("base64url");
    const session = await db.session.create({
      data: { userId: user.id, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await markIdentityVerified(db, user.id, session.id);
    actAs({ userId: user.id, token });

    await withoutOnEnterprise({ portalEnabled: false }, async () => {
      expect(await createServiceRequestAction(tenant.slug, idleActionResult, new FormData())).toMatchObject({
        status: "error",
        message: expect.stringContaining("Portal del cliente: no incluido en su plan"),
      });
    });
    expect(await db.serviceRequest.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});
