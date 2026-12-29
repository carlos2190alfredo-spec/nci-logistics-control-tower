/**
 * Cambio del correo de acceso (ADR-088). El correo nuevo queda pendiente hasta que se confirma desde él; en la base solo
 * se guarda el hash del enlace, con vencimiento y un solo uso. SIN "use server": las acciones están en
 * `account-actions.ts`.
 */
import { cutAccessWithin, NO_PENDING_EMAIL } from "@/lib/server/access-cut";
import { audit } from "@/lib/server/audit";
import { hashToken } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { isUniqueViolation } from "@/lib/server/db-errors";

export const EMAIL_CHANGE_TTL_MINUTES = 60;

/** El cambio pendiente de ese enlace, si sigue vigente. Solo lee: abrir el enlace no confirma nada. */
export async function findPendingEmailChange(token: string): Promise<{ userId: string; currentEmail: string; newEmail: string } | null> {
  if (!token || token.length > 200) return null;
  const user = await getDb().user.findFirst({
    where: { pendingEmailTokenHash: hashToken(token), pendingEmailExpiresAt: { gt: new Date() }, active: true },
    select: { id: true, email: true, pendingEmail: true },
  });
  return user?.pendingEmail ? { userId: user.id, currentEmail: user.email, newEmail: user.pendingEmail } : null;
}

export type ApplyEmailChange = { status: "ok"; oldEmail: string; newEmail: string } | { status: "invalid" } | { status: "taken" };

/**
 * Aplica el cambio de la cuenta `userId` (la de la sesión). Cierra todas las sesiones y anula los enlaces de
 * contraseña que se enviaron al correo anterior.
 */
export async function applyEmailChange(token: string, userId: string): Promise<ApplyEmailChange> {
  const pending = await findPendingEmailChange(token);
  if (!pending || pending.userId !== userId) return { status: "invalid" };
  const tokenHash = hashToken(token);
  const db = getDb();
  const memberships = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { tenantMemberships: { select: { tenantId: true } }, customerMemberships: { select: { tenantId: true } } },
  });
  // Cada empresa de la persona lo ve en su propia auditoría.
  const tenantIds = [...new Set([...memberships.tenantMemberships, ...memberships.customerMemberships].map((row) => row.tenantId))];

  try {
    const applied = await db.$transaction(async (tx) => {
      const now = new Date();
      // La condición se repite al escribir: de dos confirmaciones a la vez solo una encuentra el enlace.
      const claimed = await tx.user.updateMany({
        where: { id: userId, pendingEmailTokenHash: tokenHash, pendingEmailExpiresAt: { gt: now } },
        data: { email: pending.newEmail, emailVerified: true, emailVerifyToken: null, emailVerifyTokenExpiresAt: null, ...NO_PENDING_EMAIL },
      });
      if (claimed.count === 0) return false;
      await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
      await cutAccessWithin(tx, userId);
      for (const tenantId of tenantIds.length ? tenantIds : [null]) {
        await audit({
          tenantId,
          actorId: userId,
          actorRole: "USER",
          action: "user.email_changed",
          entity: "User",
          entityId: userId,
          before: { email: pending.currentEmail },
          after: { email: pending.newEmail },
        }, tx);
      }
      return true;
    });
    return applied ? { status: "ok", oldEmail: pending.currentEmail, newEmail: pending.newEmail } : { status: "invalid" };
  } catch (error) {
    // Alguien creó una cuenta con ese correo después de pedirlo.
    if (!isUniqueViolation(error, "email")) throw error;
    return { status: "taken" };
  }
}
