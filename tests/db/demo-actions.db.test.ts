import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { currentSession, markIdentityVerified } from "./helpers/session";
import { createTestUser, destroyTestUsers } from "./helpers/tenants";

/**
 * Crear y reiniciar la demostración contra la base real: comprueba que el borrado respeta las claves foráneas.
 * Si la base local ya tiene `demo-logistics`, falla antes de tocarla (bórrela usted si quiere correr esta prueba).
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

import { DEMO_TENANT_SLUG } from "@/lib/demo-tenant";
import { idleActionResult } from "@/lib/server/action-result";
import { resetDemoTenantAction, seedDemoTenantAction } from "@/lib/server/demo-actions";

const db = connectTestDb();
let userId: string;
let created = false;

const run = (action: typeof seedDemoTenantAction) => action(idleActionResult, new FormData());
const demo = () => db.tenant.findUnique({ where: { slug: DEMO_TENANT_SLUG }, select: { id: true, isDemo: true } });

beforeAll(async () => {
  if (await demo()) throw new Error(`La base local ya tiene ${DEMO_TENANT_SLUG}: esta prueba no la borra por su cuenta.`);
  vi.stubEnv("DEMO_TENANT_PASSWORD", randomBytes(12).toString("base64url"));
  const user = await createTestUser(db, "platform");
  userId = user.id;
  await db.user.update({ where: { id: user.id }, data: { platformRole: "PLATFORM_SUPER_ADMIN" } });
  await db.userMfaSecret.create({ data: { userId: user.id, encryptedSecret: "x", iv: "x", authTag: "x", verified: true } });
  const token = randomBytes(24).toString("base64url");
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3_600_000),
      authLevel: "MFA_VERIFIED",
    },
  });
  await markIdentityVerified(db, user.id, session.id);
  currentSession.token = token;
});

afterAll(async () => {
  const tenant = created ? await demo() : null;
  if (tenant) {
    const members = await db.tenantMembership.findMany({ where: { tenantId: tenant.id }, select: { userId: true } });
    await db.tripAssignment.deleteMany({ where: { tenantId: tenant.id } });
    await db.trip.deleteMany({ where: { tenantId: tenant.id } });
    await db.auditLog.deleteMany({ where: { tenantId: tenant.id } });
    await db.tenant.delete({ where: { id: tenant.id } });
    await destroyTestUsers(db, members.map((member) => member.userId));
  }
  if (userId) {
    await db.auditLog.deleteMany({ where: { actorId: userId } });
    await destroyTestUsers(db, [userId]);
  }
  await db.$disconnect();
});

describe("demostración desde la plataforma (BD real)", () => {
  it("se crea, y reiniciarla conserva el id y devuelve los datos iniciales", async () => {
    expect((await run(seedDemoTenantAction)).status).toBe("success");
    created = true;
    const first = (await demo())!;
    expect(first.isDemo).toBe(true);
    await db.vehicle.create({ data: { tenantId: first.id, code: "VH-EXTRA", plate: "ZZ-EXTRA", type: "CAMION" } });

    expect((await run(resetDemoTenantAction)).status).toBe("success");
    expect((await demo())?.id).toBe(first.id);
    expect(await db.vehicle.count({ where: { tenantId: first.id } })).toBe(2);
    expect(await db.trip.count({ where: { tenantId: first.id } })).toBe(3);
    expect(await db.auditLog.count({ where: { tenantId: first.id, action: "demo.reset", actorId: userId } })).toBe(1);
  });
});
