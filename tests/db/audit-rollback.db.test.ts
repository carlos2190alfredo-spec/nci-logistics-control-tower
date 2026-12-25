import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TenantRole } from "../../src/generated/prisma";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import {
  TEST_USER_DOMAIN,
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/**
 * Si no se puede escribir la constancia, el cambio no se confirma (la auditoría va en la misma transacción). El
 * fallo se provoca en la base: un disparador rechaza los `audit_logs` de la empresa y los usuarios de esta prueba.
 * La excepción son los cortes que la persona hace sobre lo suyo, que sí se aplican.
 */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({
      get: () => (currentSession.token ? { value: currentSession.token } : undefined),
      set: (_name: string, value: string) => {
        currentSession.token = value;
      },
      delete: vi.fn(),
    }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/server/welcome-mail", () => ({
  consumeOnboardingMailQuota: async () => true,
  sendMemberWelcomeMail: async () => ({ ok: true }),
  sendCustomerWelcomeMail: async () => ({ ok: true }),
  sendOwnerWelcomeMail: async () => ({ ok: true }),
}));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { transitionTripAction } from "@/lib/server/actions";
import { revokeOtherSessions, signIn, signOut } from "@/lib/server/auth";
import { createCustomerAction } from "@/lib/server/customer-actions";
import { createOpaqueToken, hashPassword, hashToken } from "@/lib/server/crypto";
import { acceptInvitation } from "@/lib/server/invitation-accept";
import { createTenantUserAction, toggleMembershipAction } from "@/lib/server/tenant-user-actions";
import { revokeTrackingLinkAction } from "@/lib/server/tracking-actions";

const db = connectTestDb();
const TRIGGER = "zz_db_reject_audit";
/** De un solo uso, distinta en cada corrida. */
const generated = randomBytes(18).toString("base64url");

let tenant: TestTenant;
let basics: TenantBasics;
const userIds: string[] = [];

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const sessionOf = (token: string) =>
  db.session.findUniqueOrThrow({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } });

async function member(role: TenantRole) {
  const created = await createMember(db, tenant.id, role);
  userIds.push(created.userId);
  return created;
}

async function dropTrigger() {
  await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${TRIGGER} ON audit_logs`);
  await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${TRIGGER}()`);
}

/** Mientras corre `run`, la base rechaza toda constancia de esta empresa o de sus usuarios de prueba. */
async function withAuditDown<T>(run: () => Promise<T>): Promise<T> {
  // Los ids son UUID de la propia base: se pueden escribir en la definición del disparador.
  const ids = userIds.map((id) => `'${id}'`).join(",") || "NULL";
  await dropTrigger();
  await db.$executeRawUnsafe(`
    CREATE FUNCTION ${TRIGGER}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.tenant_id::text = '${tenant.id}' OR NEW.actor_id::text IN (${ids}) THEN
        RAISE EXCEPTION 'auditoria caida (prueba)';
      END IF;
      RETURN NEW;
    END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER ${TRIGGER} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${TRIGGER}()`);
  try {
    return await run();
  } finally {
    await dropTrigger();
  }
}

/** El fallo puede salir como excepción o como resultado de error de la acción; lo que importa es que no quede nada. */
const settle = (promise: Promise<unknown>) =>
  promise.then(
    (value) => JSON.stringify(value) ?? "",
    (error: Error) => `${error.message}`,
  );

const auditCount = (action: string) => db.auditLog.count({ where: { tenantId: tenant.id, action } });

async function confirmedTrip(reference: string) {
  return db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference,
      status: "CONFIRMED",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date(),
    },
  });
}

beforeAll(async () => {
  await dropTrigger();
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, tenant.id);
});

afterAll(async () => {
  await dropTrigger();
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, userIds);
  await db.user.deleteMany({ where: { email: { endsWith: TEST_USER_DOMAIN } } });
  await db.$disconnect();
});

describe("sin constancia no hay cambio", () => {
  it("el disparador de la prueba rechaza de verdad las constancias", async () => {
    await expect(withAuditDown(() => db.auditLog.create({ data: { tenantId: tenant.id, action: "zz", entity: "Zz" } }))).rejects.toThrow(
      "auditoria caida",
    );
  });

  it("crear un cliente", async () => {
    const owner = await member("TENANT_OWNER");
    actAs(owner);
    const run = () => createCustomerAction(tenant.slug, idleActionResult, form({ code: "ZZ-AUD", name: "Cliente sin rastro" }));
    const count = () => db.customerAccount.count({ where: { tenantId: tenant.id, code: "ZZ-AUD" } });

    expect(await withAuditDown(() => settle(run()))).toContain("auditoria caida");
    expect(await count()).toBe(0);

    // Con la auditoría de vuelta, la misma llamada aplica el cambio y deja constancia.
    actAs(owner);
    await settle(run());
    expect(await count()).toBe(1);
    expect(await auditCount("customer.create")).toBe(1);
  });

  it("mover un viaje de estado: ni el estado ni el evento", async () => {
    const trip = await confirmedTrip("ZZ-AUD-1");
    actAs(await member("DISPATCHER"));
    const run = () =>
      transitionTripAction(tenant.slug, idleActionResult, form({ tripId: trip.id, nextStatus: "CANCELLED", reason: "Lo pidió el cliente" }));

    expect(await withAuditDown(() => settle(run()))).toContain("auditoria caida");
    expect((await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status).toBe("CONFIRMED");
    expect(await db.tripEvent.count({ where: { tripId: trip.id } })).toBe(0);
  });

  it("dar un rol: no queda ni la cuenta ni la membresía", async () => {
    actAs(await member("TENANT_OWNER"));
    const email = `sin-rastro-${randomBytes(4).toString("hex")}${TEST_USER_DOMAIN}`;
    const run = () => createTenantUserAction(tenant.slug, idleActionResult, form({ name: "Persona Nueva", email, role: "DISPATCHER" }));

    expect(await withAuditDown(() => settle(run()))).toContain("auditoria caida");
    expect(await db.user.count({ where: { email } })).toBe(0);
  });

  it("quitar un rol: la membresía sigue activa", async () => {
    const owner = await member("TENANT_OWNER");
    const target = await member("DISPATCHER");
    const row = await db.tenantMembership.findFirstOrThrow({ where: { userId: target.userId } });
    actAs(owner);
    const run = () => toggleMembershipAction(idleActionResult, form({ tenantSlug: tenant.slug, membershipId: row.id }));

    expect(await withAuditDown(() => settle(run()))).toContain("auditoria caida");
    expect((await db.tenantMembership.findUniqueOrThrow({ where: { id: row.id } })).active).toBe(true);
  });

  it("revocar un enlace de seguimiento (corte de administración): sigue vigente", async () => {
    const trip = await confirmedTrip("ZZ-AUD-2");
    const owner = await member("TENANT_OWNER");
    const link = await db.trackingLink.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        tokenHash: hashToken(createOpaqueToken()),
        createdById: owner.userId,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    actAs(owner);
    const run = () => revokeTrackingLinkAction(tenant.slug, idleActionResult, form({ linkId: link.id }));

    expect(await withAuditDown(() => settle(run()))).toContain("auditoria caida");
    expect((await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).revokedAt).toBeNull();
  });

  it("aceptar una invitación: el enlace queda sin usar y no nace la cuenta", async () => {
    const inviter = await member("TENANT_OWNER");
    const token = createOpaqueToken();
    const email = `invitada-${randomBytes(4).toString("hex")}${TEST_USER_DOMAIN}`;
    const invitation = await db.userInvitation.create({
      data: {
        tenantId: tenant.id,
        email,
        role: "DISPATCHER",
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 3_600_000),
        invitedById: inviter.userId,
      },
    });
    const form = { token, sessionUserId: null, name: "Persona Nueva", password: generated, confirmation: generated };

    expect(await withAuditDown(() => settle(acceptInvitation(db, form)))).toContain("auditoria caida");
    expect((await db.userInvitation.findUniqueOrThrow({ where: { id: invitation.id } })).usedAt).toBeNull();
    expect(await db.user.count({ where: { email } })).toBe(0);
  });

  it("iniciar sesión: no se abre la sesión nueva ni se revoca la anterior", async () => {
    const user = await createTestUser(db, "acceso");
    userIds.push(user.id);
    await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(generated) } });
    currentSession.token = "";
    await signIn(user.email, generated);
    const before = currentSession.token;
    const previous = await sessionOf(before);

    expect(await withAuditDown(() => settle(signIn(user.email, generated)))).toContain("auditoria caida");
    expect(currentSession.token).toBe(before);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
    expect((await db.session.findUniqueOrThrow({ where: { id: previous.id } })).revokedAt).toBeNull();
  });
});

describe("un corte sobre lo propio se aplica aunque la constancia falle", () => {
  async function twoSessions(): Promise<{ current: Member; otherId: string }> {
    const current = await member("DISPATCHER");
    const other = await db.session.create({
      data: {
        userId: current.userId,
        tokenHash: hashToken(createOpaqueToken()),
        expiresAt: new Date(Date.now() + 3_600_000),
        authLevel: "MFA_VERIFIED",
      },
    });
    return { current, otherId: other.id };
  }

  it("cerrar las demás sesiones", async () => {
    const { current, otherId } = await twoSessions();
    const session = await sessionOf(current.token);

    await withAuditDown(() => revokeOtherSessions(current.userId, session.id));
    expect((await db.session.findUniqueOrThrow({ where: { id: otherId } })).revokedAt).not.toBeNull();
  });

  it("cerrar sesión", async () => {
    const current = await member("DISPATCHER");
    actAs(current);
    const session = await sessionOf(current.token);

    await withAuditDown(() => settle(signOut()));
    expect((await db.session.findUniqueOrThrow({ where: { id: session.id } })).revokedAt).not.toBeNull();
  });
});
