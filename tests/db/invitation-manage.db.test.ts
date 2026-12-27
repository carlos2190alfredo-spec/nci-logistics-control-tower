import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Reenviar y anular una invitación pendiente: solo dentro de la empresa y sin dejar enlaces a medias. */
const mail = vi.hoisted(() => ({ ok: true, sent: [] as { to: string; text: string }[] }));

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
vi.mock("@/lib/server/welcome-mail", () => ({ consumeOnboardingMailQuota: async () => true }));
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  trySendMail: async (message: { to: string; text: string }) => {
    mail.sent.push(message);
    return mail.ok ? { ok: true } : { ok: false, code: "ECONNECTION" };
  },
}));

import { hashToken } from "@/lib/server/crypto";
import { resendInvitation, revokeInvitation } from "@/lib/server/invitation-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;
let other: Member;

async function pending(tenantId: string, invitedById: string) {
  return db.userInvitation.create({
    data: {
      tenantId,
      email: `inv-${randomBytes(4).toString("hex")}@zz-db.local`,
      role: "DISPATCHER",
      tokenHash: hashToken(randomBytes(16).toString("hex")),
      expiresAt: new Date(Date.now() + 3_600_000),
      invitedById,
    },
  });
}
const stored = (id: string) => db.userInvitation.findUnique({ where: { id } });
const audited = (action: string, entityId: string) => db.auditLog.count({ where: { tenantId: a.id, action, entityId } });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  other = await createMember(db, b.id, "TENANT_OWNER");
  users.push(owner.userId, other.userId);
});

beforeEach(() => {
  mail.ok = true;
  mail.sent = [];
  actAs(owner);
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("reenviar (BD real)", () => {
  it("cambia el enlace y el plazo, envía el correo y lo anota", async () => {
    const before = await pending(a.id, owner.userId);
    expect(await resendInvitation(a.slug, before.id)).toEqual({ ok: true });
    const after = (await stored(before.id))!;
    expect(after.tokenHash).not.toBe(before.tokenHash);
    expect(after.expiresAt.getTime()).toBeGreaterThan(before.expiresAt.getTime());
    expect(mail.sent.map((message) => message.to)).toEqual([before.email]);
    expect(await audited("invitation.resend", before.id)).toBe(1);
  });

  it("si el correo no sale, vuelve a valer el enlace anterior", async () => {
    const before = await pending(a.id, owner.userId);
    mail.ok = false;
    expect(await resendInvitation(a.slug, before.id)).toMatchObject({ ok: true, warning: expect.any(String) });
    const after = (await stored(before.id))!;
    expect([after.tokenHash, after.expiresAt]).toEqual([before.tokenHash, before.expiresAt]);
    expect(await audited("invitation.email_failed", before.id)).toBe(1);
  });

  it("la de otra empresa no existe para quien pregunta", async () => {
    const foreign = await pending(b.id, other.userId);
    expect(await resendInvitation(a.slug, foreign.id)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await revokeInvitation(a.slug, foreign.id)).toMatchObject({ ok: false });
    expect((await stored(foreign.id))?.tokenHash).toBe(foreign.tokenHash);
    expect(mail.sent).toEqual([]);
  });
});

describe("anular (BD real)", () => {
  it("borra la pendiente y lo anota; una segunda vez ya no existe", async () => {
    const invitation = await pending(a.id, owner.userId);
    expect(await revokeInvitation(a.slug, invitation.id)).toEqual({ ok: true });
    expect(await stored(invitation.id)).toBeNull();
    expect(await audited("invitation.revoke", invitation.id)).toBe(1);
    expect(await revokeInvitation(a.slug, invitation.id)).toMatchObject({ ok: false });
  });

  it("una ya aceptada no se borra", async () => {
    const invitation = await pending(a.id, owner.userId);
    await db.userInvitation.update({ where: { id: invitation.id }, data: { usedAt: new Date() } });
    expect(await revokeInvitation(a.slug, invitation.id)).toMatchObject({ ok: false });
    expect(await stored(invitation.id)).not.toBeNull();
  });
});
