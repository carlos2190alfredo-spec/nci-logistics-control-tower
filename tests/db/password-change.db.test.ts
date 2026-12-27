import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Cambiar la contraseña con la sesión abierta: hash, sesiones, teléfonos y constancia contra PostgreSQL real. */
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

import { changePasswordAction } from "@/lib/server/account-actions";
import { idleActionResult } from "@/lib/server/action-result";
import { hashPassword, verifyPassword } from "@/lib/server/crypto";

const db = connectTestDb();
const before = randomBytes(12).toString("base64url");
const after = randomBytes(12).toString("base64url");
let tenant: TestTenant;
let member: Member;

function change(currentPassword: string) {
  actAs(member);
  const data = new FormData();
  for (const [key, value] of Object.entries({ currentPassword, password: after, confirmation: after })) data.set(key, value);
  return changePasswordAction(idleActionResult, data);
}
const openSessions = () => db.session.count({ where: { userId: member.userId, revokedAt: null } });
const matches = async (password: string) =>
  verifyPassword((await db.user.findUniqueOrThrow({ where: { id: member.userId } })).passwordHash, password);

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  member = await createMember(db, tenant.id, "DISPATCHER");
  await db.user.update({ where: { id: member.userId }, data: { passwordHash: await hashPassword(before) } });
  await db.session.create({
    data: { userId: member.userId, tokenHash: `zz-${randomBytes(12).toString("hex")}`, expiresAt: new Date(Date.now() + 3_600_000) },
  });
});

afterAll(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: "auth.password_change", key: member.userId } });
  await db.auditLog.deleteMany({ where: { actorId: member.userId } });
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, [member.userId]);
  await db.$disconnect();
});

describe("cambiar la contraseña (BD real)", () => {
  it("sin la actual no cambia nada", async () => {
    expect(await change(after)).toMatchObject({ status: "error" });
    expect(await matches(before)).toBe(true);
    expect(await openSessions()).toBe(2);
    expect(await db.auditLog.count({ where: { actorId: member.userId, action: "auth.password_change_failed" } })).toBe(1);
  });

  it("con la actual la cambia, cierra la otra sesión y conserva la propia", async () => {
    expect(await change(before)).toMatchObject({ status: "success" });
    expect(await matches(after)).toBe(true);
    expect(await openSessions()).toBe(1);
    expect(await db.auditLog.count({ where: { actorId: member.userId, action: "auth.password_changed" } })).toBe(1);
  });
});
