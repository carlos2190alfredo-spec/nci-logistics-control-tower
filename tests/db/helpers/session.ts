import { createHash, randomBytes } from "node:crypto";
import type { TenantRole } from "../../../src/generated/prisma";
import type { Db } from "./db";
import { createTestUser } from "./tenants";

/**
 * Sesiones reales para pruebas que ejercen las guardas de verdad (rol, MFA y membresía) en lugar de simularlas.
 * La prueba simula solo `next/headers` y entrega el token activo como cookie.
 */
export const currentSession = { token: "" };

export type Member = { userId: string; token: string };

export async function createMember(
  db: Db,
  tenantId: string,
  role: TenantRole,
  options: { mfa?: boolean; recentIdentity?: boolean } = {},
): Promise<Member> {
  const user = await createTestUser(db, role.toLowerCase());
  await db.tenantMembership.create({ data: { tenantId, userId: user.id, role } });
  // Propietario y administrador solo operan con segundo factor verificado.
  if (options.mfa ?? (role === "TENANT_OWNER" || role === "TENANT_ADMIN")) {
    await db.userMfaSecret.create({ data: { userId: user.id, encryptedSecret: "x", iv: "x", authTag: "x", verified: true } });
  }
  const token = randomBytes(24).toString("base64url");
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3_600_000),
      authLevel: "MFA_VERIFIED",
    },
  });
  // Como quien acaba de entrar: las acciones delicadas no vuelven a pedir identidad (SEG-08).
  if (options.recentIdentity ?? true) await markIdentityVerified(db, user.id, session.id);
  return { userId: user.id, token };
}

/** Deja anotada una verificación de identidad en la sesión, `minutesAgo` minutos atrás. */
export async function markIdentityVerified(db: Db, userId: string, sessionId: string, minutesAgo = 0): Promise<void> {
  const completedAt = new Date(Date.now() - minutesAgo * 60_000);
  await db.mfaChallenge.create({ data: { userId, sessionId, purpose: "login", expiresAt: completedAt, completedAt } });
}

export const actAs = (member: Member) => {
  currentSession.token = member.token;
};
