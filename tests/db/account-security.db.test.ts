import { randomBytes } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import type { Prisma, TenantRole } from "../../src/generated/prisma";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/**
 * Intentos de abuso sobre las vías que sirven para quedarse con una cuenta: reiniciar la verificación en dos pasos,
 * cambiar un correo y registrar otro teléfono. Guardas, sesiones y escrituras contra PostgreSQL real; solo se simulan
 * las cookies y el envío de correo.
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
/** Ejecuta lo que la acción dejó para después de responder. */
const flush = async () => {
  for (const task of deferred.splice(0)) await task();
};

const outbox = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[] }));
vi.mock("@/lib/server/mail", async (original) => ({
  ...(await original<typeof import("@/lib/server/mail")>()),
  sendMail: vi.fn(async (message: { to: string; subject: string; text: string }) => { outbox.sent.push(message); }),
  trySendMail: vi.fn(async (message: { to: string; subject: string; text: string }) => { outbox.sent.push(message); return { ok: true }; }),
}));

import TenantActivityPage from "@/app/t/[tenantSlug]/admin/activity/page";
import { cancelEmailChangeAction, changeNameAction, confirmEmailChangeAction, requestEmailChangeAction } from "@/lib/server/account-actions";
import { idleActionResult } from "@/lib/server/action-result";
import { resetUnclaimedAccount } from "@/lib/server/account-claim";
import { requireCustomerMembership, requireTenantAccess, requireTenantPermission, signIn } from "@/lib/server/auth";
import { hashPassword, hashToken } from "@/lib/server/crypto";
import { resolveHomePath } from "@/lib/server/home-path";
import { createInvitation } from "@/lib/server/invitation-actions";
import { confirmPhoneReplacementAction, startPhoneReplacementAction } from "@/lib/server/mfa-actions";
import { decryptSecret, hashRecoveryCode } from "@/lib/server/mfa-crypto";
import { sendMail, trySendMail } from "@/lib/server/mail";
import { resetMfaByPlatformAction, resetTeamMemberMfaAction } from "@/lib/server/mfa-reset-actions";
import { changeOwnerEmailAction, resendOwnerAccessAction } from "@/lib/server/owner-access-actions";
import { listOwnerAccountActivity } from "@/lib/server/owner-access-review";
import { requestPasswordReset } from "@/lib/server/password-reset";
import { lockTenantForCreate } from "@/lib/server/trip-creation";

const db = connectTestDb();
const correct = randomBytes(18).toString("base64url");
const wrong = randomBytes(18).toString("base64url");
let correctHash = "";
let companyA: TestTenant;
let companyB: TestTenant;
const userIds: string[] = [];

type Person = Member & { membershipId: string; email: string };

async function person(tenant: TestTenant, role: TenantRole, options: { mfa?: boolean; recentIdentity?: boolean } = {}): Promise<Person> {
  const member = await createMember(db, tenant.id, role, { mfa: true, ...options });
  userIds.push(member.userId);
  await db.user.update({ where: { id: member.userId }, data: { passwordHash: correctHash } });
  const membership = await db.tenantMembership.findFirstOrThrow({ where: { userId: member.userId, tenantId: tenant.id }, include: { user: true } });
  return { ...member, membershipId: membership.id, email: membership.user.email };
}

/** Cuenta del equipo de la plataforma, con su sesión completa e identidad recién confirmada. */
async function platformPerson(role: "PLATFORM_SUPER_ADMIN" | "PLATFORM_SUPPORT"): Promise<Member & { email: string }> {
  const user = await createTestUser(db, "plataforma");
  userIds.push(user.id);
  await db.user.update({ where: { id: user.id }, data: { platformRole: role, passwordHash: correctHash } });
  await db.userMfaSecret.create({ data: { userId: user.id, encryptedSecret: "x", iv: "x", authTag: "x", verified: true } });
  const cookie = randomBytes(24).toString("base64url");
  const session = await db.session.create({
    data: { userId: user.id, tokenHash: hashToken(cookie), expiresAt: new Date(Date.now() + 3_600_000), authLevel: "MFA_VERIFIED" },
  });
  await db.mfaChallenge.create({ data: { userId: user.id, sessionId: session.id, purpose: "login", expiresAt: new Date(), completedAt: new Date() } });
  return { userId: user.id, token: cookie, email: user.email };
}

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const hasMfa = async (userId: string) => (await db.userMfaSecret.count({ where: { userId, verified: true } })) === 1;
const openSessions = (userId: string) => db.session.count({ where: { userId, revokedAt: null } });
const userById = (id: string) => db.user.findUniqueOrThrow({ where: { id } });
const audits = (action: string, entityId: string) => db.auditLog.findMany({ where: { action, entityId } });

/**
 * Deja un cambio escrito pero sin confirmar, arranca `meanwhile` y después confirma: reproduce sin azar lo que pasa
 * cuando dos peticiones se cruzan.
 */
async function whileUncommitted<T>(change: (tx: Prisma.TransactionClient) => Promise<unknown>, meanwhile: () => Promise<T>): Promise<T> {
  let commit!: () => void;
  let written!: () => void;
  const ready = new Promise<void>((resolve) => (written = resolve));
  const gate = new Promise<void>((resolve) => (commit = resolve));
  const held = db.$transaction(async (tx) => {
    await change(tx);
    written();
    await gate;
  }, { timeout: 20_000 });
  await ready;
  const running = meanwhile();
  running.catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 800));
  commit();
  await held;
  return running;
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  correctHash = await hashPassword(correct);
  companyA = await createTestTenant(db);
  companyB = await createTestTenant(db);
});

beforeEach(async () => {
  outbox.sent.length = 0;
  deferred.length = 0;
  currentSession.token = "";
  await db.rateLimitBucket.deleteMany({ where: { OR: [{ scope: { startsWith: "auth." } }, { scope: "tenant.onboarding_mail" }] } });
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: userIds } }] } });
  await destroyTestTenant(db, companyA.id);
  await destroyTestTenant(db, companyB.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("reiniciar la verificación en dos pasos desde la empresa", () => {
  const reset = (actor: Member, membershipId: string, slug = companyA.slug) => {
    actAs(actor);
    return resetTeamMemberMfaAction(slug, idleActionResult, form({ membershipId }));
  };

  it("sin confirmar la identidad no cambia nada", async () => {
    const admin = await person(companyA, "TENANT_ADMIN", { recentIdentity: false });
    const target = await person(companyA, "DISPATCHER");
    expect(await reset(admin, target.membershipId)).toMatchObject({ status: "error", reauth: expect.anything() });
    expect(await hasMfa(target.userId)).toBe(true);
    expect(await openSessions(target.userId)).toBe(1);
  });

  it("sin permiso de usuarios no llega a la persona", async () => {
    const dispatcher = await person(companyA, "DISPATCHER");
    const target = await person(companyA, "DISPATCHER");
    await expect(reset(dispatcher, target.membershipId)).rejects.toThrow("REDIRECT:");
    expect(await hasMfa(target.userId)).toBe(true);
  });

  it("no toca a quien también pertenece a otra empresa ni a quien es de la plataforma", async () => {
    const admin = await person(companyA, "TENANT_ADMIN");
    const shared = await person(companyA, "DISPATCHER");
    await db.tenantMembership.create({ data: { tenantId: companyB.id, userId: shared.userId, role: "DISPATCHER" } });
    const staff = await person(companyA, "DISPATCHER");
    await db.user.update({ where: { id: staff.userId }, data: { platformRole: "PLATFORM_SUPPORT" } });

    for (const [target, code] of [[shared, "SHARED_ACCOUNT"], [staff, "PLATFORM_ACCOUNT"]] as const) {
      // El mismo aviso en los dos casos: la empresa no sabe cuál es.
      expect(await reset(admin, target.membershipId)).toEqual({ status: "error", message: "Pida el reinicio al soporte de NCI." });
      expect(await hasMfa(target.userId)).toBe(true);
      expect(await openSessions(target.userId)).toBe(1);
      expect(await audits("mfa.reset_denied", target.userId)).toEqual([expect.objectContaining({ tenantId: companyA.id, after: { code } })]);
    }
    expect(outbox.sent).toEqual([]);
  });

  it("un administrador no reinicia a un propietario, ni nadie a sí mismo", async () => {
    const admin = await person(companyA, "TENANT_ADMIN");
    const owner = await person(companyA, "TENANT_OWNER");
    expect(await reset(admin, owner.membershipId)).toMatchObject({ status: "error" });
    expect(await reset(admin, admin.membershipId)).toMatchObject({ status: "error" });
    expect(await hasMfa(owner.userId)).toBe(true);
    expect(await hasMfa(admin.userId)).toBe(true);
  });

  it("con la membresía de otra empresa no encuentra a nadie, y en la empresa ajena no entra", async () => {
    const admin = await person(companyA, "TENANT_ADMIN");
    const outsider = await person(companyB, "DISPATCHER");
    expect(await reset(admin, outsider.membershipId)).toMatchObject({ status: "error" });
    await expect(reset(admin, outsider.membershipId, companyB.slug)).rejects.toThrow("REDIRECT:");
    expect(await hasMfa(outsider.userId)).toBe(true);
  });

  it("a alguien solo de su empresa: quita el segundo factor, cierra sus sesiones, anota y avisa", async () => {
    const admin = await person(companyA, "TENANT_ADMIN");
    const target = await person(companyA, "DISPATCHER");
    await db.mfaRecoveryCode.create({ data: { userId: target.userId, codeHash: hashRecoveryCode("viejo") } });
    await db.user.update({
      where: { id: target.userId },
      data: { pendingEmail: "otro@zz-db.local", pendingEmailTokenHash: hashToken("t"), pendingEmailExpiresAt: new Date(Date.now() + 60_000) },
    });

    expect(await reset(admin, target.membershipId)).toMatchObject({ status: "success" });
    expect(await hasMfa(target.userId)).toBe(false);
    expect(await db.mfaRecoveryCode.count({ where: { userId: target.userId } })).toBe(0);
    expect(await openSessions(target.userId)).toBe(0);
    expect((await userById(target.userId)).pendingEmail).toBeNull();
    expect((await userById(target.userId)).passwordHash).toBe(correctHash);
    expect(await openSessions(admin.userId)).toBe(1);
    expect(await audits("mfa.reset_by_company", target.userId)).toEqual([expect.objectContaining({ tenantId: companyA.id, actorId: admin.userId })]);
    expect(outbox.sent.map((mail) => mail.to)).toEqual([target.email]);
  });
});

describe("reiniciar desde la plataforma", () => {
  it("solo el super administrador, nunca a sí mismo, y queda en la auditoría de cada empresa", async () => {
    const support = await platformPerson("PLATFORM_SUPPORT");
    const boss = await platformPerson("PLATFORM_SUPER_ADMIN");
    const target = await person(companyA, "TENANT_OWNER");
    await db.tenantMembership.create({ data: { tenantId: companyB.id, userId: target.userId, role: "DISPATCHER" } });
    const run = (actor: Member, email: string) => {
      actAs(actor);
      return resetMfaByPlatformAction(idleActionResult, form({ email }));
    };

    await expect(run(support, target.email)).rejects.toThrow("REDIRECT:");
    expect(await run(boss, boss.email)).toMatchObject({ status: "error" });
    expect(await hasMfa(boss.userId)).toBe(true);

    expect(await run(boss, target.email)).toMatchObject({ status: "success" });
    expect(await hasMfa(target.userId)).toBe(false);
    expect(await openSessions(target.userId)).toBe(0);
    const logged = await audits("mfa.reset_by_platform", target.userId);
    expect(logged.map((row) => row.tenantId).sort()).toEqual([companyA.id, companyB.id].sort());
  });
});

describe("corregir el correo del propietario", () => {
  const change = (actor: Member, tenantId: string, membershipId: string, email: string) => {
    actAs(actor);
    return changeOwnerEmailAction(idleActionResult, form({ tenantId, membershipId, email }));
  };
  const freshEmail = () => `nuevo-${randomBytes(4).toString("hex")}@zz-db.local`;

  it("se niega con cuentas compartidas, del personal, ajenas a la empresa o con un correo ocupado", async () => {
    const boss = await platformPerson("PLATFORM_SUPER_ADMIN");
    const support = await platformPerson("PLATFORM_SUPPORT");
    const shared = await person(companyA, "TENANT_OWNER");
    await db.tenantMembership.create({ data: { tenantId: companyB.id, userId: shared.userId, role: "DISPATCHER" } });
    const staff = await person(companyA, "TENANT_OWNER");
    await db.user.update({ where: { id: staff.userId }, data: { platformRole: "PLATFORM_SUPPORT" } });
    const owner = await person(companyA, "TENANT_OWNER");
    const dispatcher = await person(companyA, "DISPATCHER");

    await expect(change(support, companyA.id, owner.membershipId, freshEmail())).rejects.toThrow("REDIRECT:");
    for (const [tenantId, membershipId, email] of [
      [companyA.id, shared.membershipId, freshEmail()],
      [companyA.id, staff.membershipId, freshEmail()],
      [companyA.id, dispatcher.membershipId, freshEmail()],
      [companyB.id, owner.membershipId, freshEmail()],
      [companyA.id, owner.membershipId, dispatcher.email],
    ] as const) {
      expect(await change(boss, tenantId, membershipId, email)).toMatchObject({ status: "error" });
    }
    for (const who of [shared, staff, owner, dispatcher]) {
      expect((await userById(who.userId)).email).toBe(who.email);
      expect(await openSessions(who.userId)).toBe(1);
    }
    expect(outbox.sent).toEqual([]);
  });

  it("al corregirlo pierde sesiones, contraseña y segundo factor; se avisa al anterior y se anota", async () => {
    const boss = await platformPerson("PLATFORM_SUPER_ADMIN");
    const owner = await person(companyA, "TENANT_OWNER");
    await db.tenant.update({ where: { id: companyA.id }, data: { contactEmail: owner.email } });
    const email = freshEmail();

    expect(await change(boss, companyA.id, owner.membershipId, email)).toMatchObject({ status: "success" });
    const after = await userById(owner.userId);
    expect(after.email).toBe(email);
    expect(after.passwordHash).not.toBe(correctHash);
    expect(after.emailVerified).toBe(false);
    expect(await openSessions(owner.userId)).toBe(0);
    expect(await hasMfa(owner.userId)).toBe(false);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: companyA.id } })).contactEmail).toBe(email);
    expect(outbox.sent.map((mail) => mail.to)).toEqual([email, owner.email]);
    expect(await audits("tenant.owner_email_change", owner.userId)).toEqual([
      expect.objectContaining({ tenantId: companyA.id, before: { email: owner.email }, after: { email } }),
    ]);

    // Reenviar: vale mientras nunca haya entrado; después ya no se le anulan sus enlaces.
    actAs(boss);
    const resend = () => resendOwnerAccessAction(idleActionResult, form({ tenantId: companyA.id, membershipId: owner.membershipId }));
    expect(await resend()).toMatchObject({ status: "success" });
    await db.user.update({ where: { id: owner.userId }, data: { lastLoginAt: new Date() } });
    expect(await resend()).toMatchObject({ status: "error" });
  });
});

describe("lo que hizo quien tuvo la cuenta de propietario", () => {
  const change = (actor: Member, membershipId: string, email: string) => {
    actAs(actor);
    return changeOwnerEmailAction(idleActionResult, form({ tenantId: companyA.id, membershipId, email }));
  };
  const freshEmail = () => `corregido-${randomBytes(4).toString("hex")}@zz-db.local`;
  const invite = (invitedById: string, label: string, usedAt: Date | null = null) =>
    db.userInvitation.create({
      data: {
        tenantId: companyA.id,
        email: `${label}-${randomBytes(4).toString("hex")}@zz-db.local`,
        role: "TENANT_ADMIN",
        tokenHash: hashToken(randomBytes(24).toString("base64url")),
        expiresAt: new Date(Date.now() + 3_600_000),
        invitedById,
        usedAt,
      },
    });

  it("se le muestra al soporte, sus invitaciones sin usar se anulan y después se puede reenviar el acceso", async () => {
    const boss = await platformPerson("PLATFORM_SUPER_ADMIN");
    const owner = await person(companyA, "TENANT_OWNER");
    const colleague = await person(companyA, "TENANT_ADMIN");
    await db.user.update({ where: { id: owner.userId }, data: { lastLoginAt: new Date() } });
    const pending = await invite(owner.userId, "pendiente");
    const used = await invite(owner.userId, "usada", new Date());
    const legitimate = await invite(colleague.userId, "de-otra-persona");
    await db.auditLog.create({
      data: { tenantId: companyA.id, actorId: owner.userId, action: "user.create", entity: "User", after: { email: "creado@zz-db.local", role: "DISPATCHER" } },
    });
    // Lo que hiciera en otra empresa no sale en la revisión de esta.
    await db.auditLog.create({
      data: { tenantId: companyB.id, actorId: owner.userId, action: "user.create", entity: "User", after: { email: "ajeno@zz-db.local" } },
    });

    const review = JSON.stringify(await listOwnerAccountActivity(companyA.id, owner.userId));
    expect(review).toContain("creado@zz-db.local");
    expect(review).toContain(used.email);
    expect(review).not.toContain("ajeno@zz-db.local");
    expect(review).not.toContain(legitimate.email);

    expect(await change(boss, owner.membershipId, freshEmail())).toMatchObject({ status: "success", message: expect.stringContaining("anuladas: 1") });
    const left = await db.userInvitation.findMany({ where: { id: { in: [pending.id, used.id, legitimate.id] } }, select: { id: true } });
    expect(left.map((row) => row.id).sort()).toEqual([used.id, legitimate.id].sort());
    expect(await audits("invitation.revoke", pending.id)).toEqual([
      expect.objectContaining({ tenantId: companyA.id, actorId: boss.userId, after: expect.objectContaining({ reason: "owner_email_change" }) }),
    ]);
    expect((await userById(owner.userId)).lastLoginAt).toBeNull();
    actAs(boss);
    expect(await resendOwnerAccessAction(idleActionResult, form({ tenantId: companyA.id, membershipId: owner.membershipId }))).toMatchObject({ status: "success" });
  });

  it("una invitación que se está enviando mientras se corrige el correo no llega a guardarse", async () => {
    const company = await createTestTenant(db);
    const owner = await person(company, "TENANT_OWNER");
    const invited = `tarde-${randomBytes(4).toString("hex")}@zz-db.local`;
    actAs(owner);
    await expect(
      whileUncommitted(
        async (tx) => {
          await lockTenantForCreate(tx, company.id);
          await resetUnclaimedAccount(tx, owner.userId, "!");
          await tx.user.update({ where: { id: owner.userId }, data: { email: freshEmail() } });
        },
        () => createInvitation(company.slug, invited, "TENANT_ADMIN"),
      ),
    ).rejects.toThrow("REDIRECT:/login");
    expect(await db.userInvitation.count({ where: { tenantId: company.id } })).toBe(0);
    await destroyTestTenant(db, company.id);
  });

  it("un enlace de contraseña pedido al correo anterior durante la corrección no queda vivo", async () => {
    const owner = await person(companyA, "TENANT_OWNER");
    const delivery = await whileUncommitted(
      async (tx) => {
        await resetUnclaimedAccount(tx, owner.userId, "!");
        await tx.user.update({ where: { id: owner.userId }, data: { email: freshEmail() } });
      },
      () => requestPasswordReset(owner.email, "203.0.113.7"),
    );
    expect(delivery).toBeNull();
    expect(await db.passwordResetToken.count({ where: { userId: owner.userId, usedAt: null, revokedAt: null } })).toBe(0);
  });
});

describe("entrar mientras cambia la contraseña", () => {
  it("con la contraseña anterior no nace ninguna sesión que sobreviva", async () => {
    const actor = await person(companyA, "DISPATCHER", { mfa: false });
    await db.session.deleteMany({ where: { userId: actor.userId } });
    const result = await whileUncommitted(
      async (tx) => {
        await tx.user.update({ where: { id: actor.userId }, data: { passwordHash: "!" } });
        await tx.session.updateMany({ where: { userId: actor.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      },
      () => signIn(actor.email, correct),
    );
    expect(result).toEqual({ ok: false, message: "Credenciales inválidas." });
    expect(await openSessions(actor.userId)).toBe(0);
  });

  it("sin cruce, la contraseña correcta entra", async () => {
    const actor = await person(companyA, "DISPATCHER", { mfa: false });
    expect(await signIn(actor.email, correct)).toEqual({ ok: true, mfaRequired: false });
  });
});

describe("cambiar el propio nombre", () => {
  const rename = (actor: Member, name: string) => {
    actAs(actor);
    return changeNameAction(idleActionResult, form({ name }));
  };
  /** Todos los textos que pinta una página, sin montarla. */
  const texts = (node: ReactNode): string => {
    if (Array.isArray(node)) return node.map(texts).join(" ");
    if (typeof node === "string" || typeof node === "number") return String(node);
    return isValidElement<{ children?: ReactNode }>(node) ? texts(node.props.children) : "";
  };

  it("queda en la auditoría de cada empresa, con un tope diario, y la actividad muestra el correo del autor", async () => {
    const actor = await person(companyA, "DISPATCHER");
    const admin = await person(companyA, "TENANT_ADMIN");
    await db.tenantMembership.create({ data: { tenantId: companyB.id, userId: actor.userId, role: "DISPATCHER" } });

    expect(await rename(actor, "Nombre Uno")).toMatchObject({ status: "success" });
    expect((await audits("user.name_changed", actor.userId)).map((row) => row.tenantId).sort()).toEqual([companyA.id, companyB.id].sort());
    expect(await rename(actor, "Nombre Dos")).toMatchObject({ status: "success" });
    expect(await rename(actor, "Nombre Tres")).toMatchObject({ status: "success" });
    expect(await rename(actor, "Nombre Cuatro")).toMatchObject({ status: "error" });
    expect((await userById(actor.userId)).name).toBe("Nombre Tres");

    actAs(admin);
    const page = texts(await TenantActivityPage({ params: Promise.resolve({ tenantSlug: companyA.slug }), searchParams: Promise.resolve({}) }));
    expect(page).toContain("Nombre Tres");
    expect(page).toContain(actor.email);
  });
});

describe("cambiar el propio correo", () => {
  const request = async (actor: Member, email: string) => {
    actAs(actor);
    const result = await requestEmailChangeAction(idleActionResult, form({ email }));
    await flush();
    return result;
  };
  const confirm = (actor: Member, link: string) => {
    actAs(actor);
    return confirmEmailChangeAction(idleActionResult, form({ token: link }));
  };
  const sentLink = () => /\/confirmar-correo\/([A-Za-z0-9_-]+)/.exec(outbox.sent.map((mail) => mail.text).join("\n"))?.[1] ?? "";
  const freshEmail = () => `propio-${randomBytes(4).toString("hex")}@zz-db.local`;

  it("sin confirmar la identidad no deja nada pendiente", async () => {
    const actor = await person(companyA, "DISPATCHER", { recentIdentity: false });
    expect(await request(actor, freshEmail())).toMatchObject({ status: "error", reauth: expect.anything() });
    expect((await userById(actor.userId)).pendingEmail).toBeNull();
    expect(outbox.sent).toEqual([]);
  });

  it("solo guarda el hash, avisa a la dirección anterior y el enlace sirve una sola vez y a su dueño", async () => {
    const actor = await person(companyA, "DISPATCHER");
    const thief = await person(companyB, "DISPATCHER");
    const email = freshEmail();
    expect(await request(actor, email)).toMatchObject({ status: "success" });
    const link = sentLink();
    expect(link.length).toBeGreaterThan(30);
    expect(outbox.sent.map((mail) => mail.to)).toEqual([email, actor.email]);
    const pending = await userById(actor.userId);
    expect(pending).toMatchObject({ email: actor.email, pendingEmail: email, pendingEmailTokenHash: hashToken(link) });
    expect(JSON.stringify(pending)).not.toContain(link);
    expect(pending.pendingEmailExpiresAt!.getTime() - Date.now()).toBeLessThanOrEqual(60 * 60 * 1000);
    expect(JSON.stringify(await db.auditLog.findMany({ where: { actorId: actor.userId } }))).not.toContain(link);

    expect(await confirm(thief, link)).toMatchObject({ status: "error" });
    expect((await userById(actor.userId)).email).toBe(actor.email);
    expect((await userById(thief.userId)).email).toBe(thief.email);

    outbox.sent.length = 0;
    await expect(confirm(actor, link)).rejects.toThrow("REDIRECT:/login?correo=cambiado");
    expect(await userById(actor.userId)).toMatchObject({ email, pendingEmail: null, pendingEmailTokenHash: null, emailVerified: true });
    expect(await openSessions(actor.userId)).toBe(0);
    expect(outbox.sent.map((mail) => mail.to)).toEqual([actor.email]);
    expect(await audits("user.email_changed", actor.userId)).toEqual([expect.objectContaining({ tenantId: companyA.id })]);
    // La sesión se cerró y el enlace se gastó.
    await expect(confirm(actor, link)).rejects.toThrow("REDIRECT:/login");
  });

  it("vencido o anulado no sirve", async () => {
    const actor = await person(companyA, "DISPATCHER");
    await request(actor, freshEmail());
    const expired = sentLink();
    await db.user.update({ where: { id: actor.userId }, data: { pendingEmailExpiresAt: new Date(Date.now() - 1000) } });
    expect(await confirm(actor, expired)).toMatchObject({ status: "error" });

    outbox.sent.length = 0;
    await request(actor, freshEmail());
    const cancelled = sentLink();
    actAs(actor);
    await cancelEmailChangeAction(idleActionResult, form({}));
    expect(await confirm(actor, cancelled)).toMatchObject({ status: "error" });
    expect((await userById(actor.userId)).email).toBe(actor.email);
  });

  it("con una dirección ocupada responde igual que con una libre y no envía ningún enlace a nadie más", async () => {
    const actor = await person(companyA, "DISPATCHER");
    const other = await person(companyB, "DISPATCHER");
    const free = await request(actor, freshEmail());
    outbox.sent.length = 0;
    const taken = await request(actor, other.email);
    expect(taken).toEqual(free);
    expect(outbox.sent.map((mail) => mail.to)).toEqual([actor.email]);
    expect(sentLink()).toBe("");
  });

  it("responde antes de enviar nada, y un correo que falla no cambia la respuesta ni lo pendiente", async () => {
    const actor = await person(companyA, "DISPATCHER");
    const other = await person(companyB, "DISPATCHER");
    const answers = [];
    for (const email of [freshEmail(), other.email]) {
      actAs(actor);
      answers.push(await requestEmailChangeAction(idleActionResult, form({ email })));
      // La respuesta ya está y todavía no salió ningún correo: el tiempo no depende de la dirección.
      expect(outbox.sent).toEqual([]);
      vi.mocked(trySendMail).mockResolvedValueOnce({ ok: false, code: "EFALLA", message: "sin servidor" });
      await flush();
      expect((await userById(actor.userId)).pendingEmail).toBe(email);
      outbox.sent.length = 0;
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(sendMail).not.toHaveBeenCalledWith(expect.objectContaining({ subject: "Confirme su correo nuevo" }));
  });
});

describe("registrar un teléfono nuevo", () => {
  const start = (actor: Member, values: Record<string, string>) => {
    actAs(actor);
    return startPhoneReplacementAction(null, form(values));
  };
  const confirm = (actor: Member, values: Record<string, string>) => {
    actAs(actor);
    return confirmPhoneReplacementAction(null, form(values));
  };
  const totpNow = (key: string) => new TOTP({ secret: key, algorithm: "SHA1", digits: 6, period: 30 }).generate();

  it("una sesión abierta no basta: exige la contraseña y un código de recuperación", async () => {
    const actor = await person(companyA, "DISPATCHER");
    const attempts: Record<string, string>[] = [{}, { password: wrong }, { password: correct }, { password: correct, recoveryCode: "inventado" }];
    for (const values of attempts) expect(await start(actor, values)).toHaveProperty("error");
    expect(await db.mfaChallenge.count({ where: { userId: actor.userId, purpose: "recovery" } })).toBe(0);
  });

  it("el comprobante vale solo en su sesión; al confirmar cambia el secreto y cierra las demás", async () => {
    const actor = await person(companyA, "DISPATCHER");
    const intruder = await person(companyB, "DISPATCHER");
    for (const who of [actor, intruder]) await db.mfaRecoveryCode.create({ data: { userId: who.userId, codeHash: hashRecoveryCode("uno") } });
    await db.tenantMembership.create({ data: { tenantId: companyB.id, userId: actor.userId, role: "DISPATCHER" } });
    await db.session.create({ data: { userId: actor.userId, tokenHash: hashToken(wrong), expiresAt: new Date(Date.now() + 3_600_000) } });

    const mine = await start(actor, { password: correct, recoveryCode: "uno" });
    if (!mine || !("ticket" in mine)) throw new Error("no empezó");
    const theirs = await start(intruder, { password: correct, recoveryCode: "uno" });
    if (!theirs || !("ticket" in theirs)) throw new Error("no empezó");

    expect(await confirm(intruder, { ticket: mine.ticket!, code: totpNow(mine.secret!) })).toHaveProperty("error");
    expect(await confirm(actor, { ticket: theirs.ticket!, code: totpNow(theirs.secret!) })).toHaveProperty("error");

    expect(await confirm(actor, { ticket: mine.ticket!, code: totpNow(mine.secret!) })).toHaveProperty("recoveryCodes");
    const stored = await db.userMfaSecret.findUniqueOrThrow({ where: { userId: actor.userId } });
    expect(decryptSecret(stored.encryptedSecret, stored.iv, stored.authTag)).toBe(mine.secret);
    expect(await openSessions(actor.userId)).toBe(1);
    // Una constancia en cada empresa de la persona.
    expect((await audits("mfa.phone_replaced", actor.userId)).map((row) => row.tenantId).sort()).toEqual([companyA.id, companyB.id].sort());
    // El mismo comprobante no se vuelve a usar.
    expect(await confirm(actor, { ticket: mine.ticket!, code: totpNow(mine.secret!) })).toHaveProperty("error");
  });
});

describe("empresa suspendida", () => {
  it("solo quien es de ella va a /inicio; a otros les responde igual que una que no existe", async () => {
    const suspended = await createTestTenant(db);
    const member = await person(suspended, "DISPATCHER", { mfa: false });
    const outsider = await person(companyA, "DISPATCHER", { mfa: false });
    await db.tenant.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
    const guards = (slug: string) => [
      () => requireTenantAccess(slug),
      () => requireCustomerMembership(slug),
      () => requireTenantPermission(slug, "tenant.activity.view"),
    ];

    actAs(member);
    for (const guard of guards(suspended.slug)) await expect(guard()).rejects.toThrow("REDIRECT:/inicio");
    actAs(outsider);
    for (const slug of [suspended.slug, companyB.slug, "zz-db-no-existe"]) {
      for (const guard of guards(slug)) await expect(guard()).rejects.toThrow("REDIRECT:/login");
    }
    await destroyTestTenant(db, suspended.id);
  });

  it("quien tiene otra empresa activa cae en la activa; si no tiene ninguna, en el aviso", async () => {
    const suspended = await createTestTenant(db);
    const member = await person(suspended, "DISPATCHER", { mfa: false });
    await db.tenant.update({ where: { id: suspended.id }, data: { status: "SUSPENDED" } });
    expect(await resolveHomePath(member.userId)).toBe("/sin-acceso");
    await db.tenantMembership.create({ data: { tenantId: companyA.id, userId: member.userId, role: "DISPATCHER" } });
    expect(await resolveHomePath(member.userId)).toContain(`/t/${companyA.slug}`);
    await destroyTestTenant(db, suspended.id);
  });
});
