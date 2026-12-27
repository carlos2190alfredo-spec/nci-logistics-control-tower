"use server";

/**
 * Acciones de la cuenta propia: valen para cualquier persona con sesión (equipo, portal o plataforma), así que no
 * llevan empresa ni permiso. La identidad sale siempre de la sesión.
 */
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { getCurrentSession, requireAuthenticatedUser } from "@/lib/server/auth";
import { hashPassword, verifyPassword } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";
import { RESET_MAX_PASSWORD_LENGTH, RESET_MIN_PASSWORD_LENGTH } from "@/lib/server/password-reset";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

const WRONG_CURRENT_PASSWORD = "La contraseña actual no es correcta.";
/** Intentos de acertar la contraseña actual: una sesión robada no puede probar sin fin. */
const ATTEMPTS = { limit: 5, windowSeconds: 15 * 60 };

const changePasswordSchema = z
  .object({
    currentPassword: z.string({ error: "Escriba su contraseña actual." }).max(1024, "La contraseña actual es demasiado larga."),
    // La misma política que el restablecimiento por correo y la aceptación de invitaciones.
    password: z
      .string({ error: "Escriba la contraseña nueva." })
      .min(RESET_MIN_PASSWORD_LENGTH, `La contraseña debe tener al menos ${RESET_MIN_PASSWORD_LENGTH} caracteres.`)
      .max(RESET_MAX_PASSWORD_LENGTH, `La contraseña no puede superar ${RESET_MAX_PASSWORD_LENGTH} caracteres.`),
    confirmation: z.string({ error: "Repita la contraseña nueva." }),
  })
  .refine((value) => value.password === value.confirmation, { path: ["confirmation"], message: "Las contraseñas no coinciden." });

/** Cambia la contraseña con la sesión abierta. Cierra las demás sesiones; la de quien la cambia sigue. */
export async function changePasswordAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requireAuthenticatedUser();
  const identity = await requireRecentIdentity();
  if (identity) return identity;
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const parsed = parseForm(changePasswordSchema, formData);
  // Sin `values`: una contraseña nunca vuelve al navegador.
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors });

  const rate = await enforceRateLimit({ scope: "auth.password_change", key: user.id, ...ATTEMPTS });
  if (!rate.allowed) {
    logger.warn("password change rate limited", { userId: user.id });
    return actionError("Demasiados intentos. Espere unos minutos.");
  }

  const db = getDb();
  const actorRole = user.platformRole ?? "USER";
  const stored = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
  if (!(await verifyPassword(stored.passwordHash, parsed.data.currentPassword))) {
    await audit({ actorId: user.id, actorRole, action: "auth.password_change_failed", entity: "User", entityId: user.id });
    return actionError(WRONG_CURRENT_PASSWORD, { fieldErrors: { currentPassword: WRONG_CURRENT_PASSWORD } });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const changed = await db.$transaction(async (tx) => {
    const now = new Date();
    // Condicionado al hash que se comprobó: si cambió entretanto (otro cambio o un restablecimiento), no se pisa.
    const { count } = await tx.user.updateMany({
      where: { id: user.id, passwordHash: stored.passwordHash },
      data: { passwordHash, failedLoginAttempts: 0 },
    });
    if (count !== 1) return false;
    const closed = await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null, id: { not: session.id } },
      data: { revokedAt: now },
    });
    // Un enlace de restablecimiento pendiente o un teléfono enlazado no sobreviven al cambio.
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null, revokedAt: null }, data: { revokedAt: now } });
    await tx.driverLocationDevice.deleteMany({ where: { userId: user.id } });
    await audit(
      { actorId: user.id, actorRole, action: "auth.password_changed", entity: "User", entityId: user.id, after: { closedSessions: closed.count } },
      tx,
    );
    return true;
  });

  if (!changed) return actionError("La contraseña cambió mientras tanto. Vuelva a iniciar sesión.");
  return actionOk("Contraseña cambiada. Se cerraron sus demás sesiones.");
}
