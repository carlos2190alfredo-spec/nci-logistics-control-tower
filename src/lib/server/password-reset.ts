import { randomBytes } from "node:crypto";
import { raiseAlert, resolveAlert } from "@/lib/observability/alerts";
import { NO_PENDING_EMAIL } from "@/lib/server/access-cut";
import { appUrl } from "@/lib/server/app-url";
import { audit } from "@/lib/server/audit";
import { hashPassword, hashToken, keyedHash } from "@/lib/server/crypto";
import type { Prisma } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";
import { describeMailError, sendMail } from "@/lib/server/mail";

const TOKEN_TTL_MINUTES = 20;
/** Vigencia del enlace de "establecer contrasena" de cuentas nuevas (igual que la verificacion de correo). */
export const SETUP_TOKEN_TTL_HOURS = 48;
export const RESET_MIN_PASSWORD_LENGTH = 10;
export const RESET_MAX_PASSWORD_LENGTH = 128;

/**
 * Genera un token opaco de 32 bytes y persiste solo su hash. El token en claro
 * SOLO se retorna al llamador (para incluirlo en el correo). Nunca se registra.
 */
function generateToken() {
  return randomBytes(32).toString("base64url");
}

/** Enlace del formulario de restablecimiento; sin fallback a localhost fuera de local. */
export function passwordResetUrl(token: string) {
  return appUrl(`/recuperar/${encodeURIComponent(token)}`);
}

/**
 * Invalida los tokens vigentes del usuario y crea uno nuevo (solo se guarda el
 * hash). Devuelve el token en claro para incluirlo en el correo a `email`.
 *
 * Devuelve `null` si la cuenta ya no tiene ese correo: el bloqueo espera a quien lo esté cambiando, así que nunca sale
 * a la dirección anterior un enlace que sobreviva al cambio.
 */
async function createResetToken(
  userId: string,
  email: string,
  ttlMs: number,
  requesterIp?: string,
  record?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<string | null> {
  const now = new Date();
  const token = generateToken();
  const tokenHash = hashToken(token);
  const created = await getDb().$transaction(async (tx) => {
    const current = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${userId}::uuid AND lower(email) = lower(${email}) FOR NO KEY UPDATE`;
    if (current.length === 0) return false;
    await tx.passwordResetToken.updateMany({
      where: { userId, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    await tx.passwordResetToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt: new Date(now.getTime() + ttlMs),
        requestedIpHash: requesterIp ? keyedHash(requesterIp, "reset-ip") : null,
      },
    });
    await record?.(tx);
    return true;
  });
  return created ? token : null;
}

/**
 * Token de un solo uso para que una cuenta NUEVA defina su contrasena (alta de
 * tenant o de usuario). Reemplaza el envio de contrasenas por correo: la cuenta
 * nace con una contrasena aleatoria que nadie conoce y la persona entra por el
 * mismo formulario `/recuperar/[token]`.
 */
export async function issuePasswordSetupToken(userId: string, email: string): Promise<string> {
  const token = await createResetToken(userId, email, SETUP_TOKEN_TTL_HOURS * 60 * 60 * 1000);
  if (!token) throw new Error("El correo de la cuenta cambió antes de enviar el acceso.");
  return token;
}

/** Contrasena aleatoria sin dueno, para cuentas que se activan con enlace. */
export function generateUnusablePassword(): string {
  return randomBytes(32).toString("base64url");
}

async function sendResetEmail(email: string, token: string) {
  const link = passwordResetUrl(token);
  const body = [
    "Hola,",
    "",
    "Recibimos una solicitud para restablecer la contraseña de su cuenta en NCI Logistics Control Tower.",
    "",
    `Puede completar el restablecimiento con el siguiente enlace, válido por ${TOKEN_TTL_MINUTES} minutos:`,
    "",
    link,
    "",
    "Si no reconoce esta solicitud, ignore este correo. Su cuenta seguirá activa.",
    "",
    "Este mensaje fue generado automáticamente. No responda a esta dirección.",
    "",
    "NCI Automation",
  ].join("\n");
  await sendMail({ to: email, subject: "Restablecer su contraseña", text: body });
}

/**
 * Solicita un token de restablecimiento. Nunca revela si el correo existe:
 * ejecuta el mismo trabajo aparente si el usuario no existe (delay artificial
 * y sin generar token). El llamador aplica su propio delay constante.
 *
 * El correo no se envía aquí: se devuelve la tarea para que el llamador la ejecute DESPUÉS de responder; esperar
 * al servidor de correo solo cuando la cuenta existe la delataba por el tiempo de respuesta (SEG-06).
 */
export async function requestPasswordReset(email: string, requesterIp: string): Promise<(() => Promise<void>) | null> {
  const normalized = email.trim().toLowerCase();
  const db = getDb();
  const user = await db.user.findUnique({ where: { email: normalized } });
  if (!user || !user.active) {
    logger.info("password reset requested for unknown user", { emailHash: keyedHash(normalized, "reset-email") });
    return null;
  }

  const token = await createResetToken(user.id, user.email, TOKEN_TTL_MINUTES * 60 * 1000, requesterIp, (tx) =>
    audit({
      actorId: user.id,
      actorRole: user.platformRole ?? "USER",
      action: "auth.password_reset_requested",
      entity: "User",
      entityId: user.id,
    }, tx),
  );

  return token ? () => deliverResetEmail(user.email, token) : null;
}

async function deliverResetEmail(email: string, token: string): Promise<void> {
  try {
    await sendResetEmail(email, token);
    // Si una alerta previa por fallo de correo sigue activa, el envio exitoso la cierra.
    await resolveAlert("mail.password_reset.failed").catch(() => undefined);
  } catch (error) {
    // La respuesta al usuario es siempre la misma (no revela si el correo existe),
    // por eso el fallo se registra y se alerta: de lo contrario nadie se entera.
    const failure = describeMailError(error);
    logger.error("password reset mail failed", {
      service: "mail",
      component: "password-reset",
      outcome: "FAILED",
      errorCode: failure.code,
      safeMessage: failure.message,
    });
    await raiseAlert({
      severity: "P1",
      source: "mail:password-reset",
      title: "Falló el envío del correo de restablecimiento de contraseña",
      description: `Código ${failure.code}. Revise MAIL_HOST, MAIL_USER, MAIL_PASSWORD, MAIL_FROM y NEXT_PUBLIC_APP_URL.`,
      dedupeKey: "mail.password_reset.failed",
      notify: false,
    }).catch(() => undefined);
  }
}

export type ResetValidation =
  | { ok: true; userId: string }
  | { ok: false; reason: "INVALID" | "EXPIRED" | "USED" | "REVOKED" };

/** Valida sin consumir. Útil para renderizar el formulario de restablecimiento. */
export async function validateResetToken(token: string): Promise<ResetValidation> {
  const record = await getDb().passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record) return { ok: false, reason: "INVALID" };
  if (record.usedAt) return { ok: false, reason: "USED" };
  if (record.revokedAt) return { ok: false, reason: "REVOKED" };
  if (record.expiresAt <= new Date()) return { ok: false, reason: "EXPIRED" };
  return { ok: true, userId: record.userId };
}

/**
 * Consume un token: verifica, cambia el hash de contraseña, invalida TODAS
 * las sesiones activas del usuario y marca el token como usado. Todo en una
 * misma transacción para evitar reuso.
 */
export async function consumeResetToken(
  token: string,
  newPassword: string,
): Promise<{ ok: true; userId: string } | { ok: false; reason: "INVALID" | "EXPIRED" | "USED" | "REVOKED" | "WEAK" }> {
  if (newPassword.length < RESET_MIN_PASSWORD_LENGTH || newPassword.length > RESET_MAX_PASSWORD_LENGTH) {
    return { ok: false, reason: "WEAK" };
  }
  const db = getDb();
  const tokenHash = hashToken(token);
  const now = new Date();
  const passwordHash = await hashPassword(newPassword);

  const outcome = await db.$transaction(async (tx) => {
    const record = await tx.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!record) return { ok: false as const, reason: "INVALID" as const };
    if (record.usedAt) return { ok: false as const, reason: "USED" as const };
    if (record.revokedAt) return { ok: false as const, reason: "REVOKED" as const };
    if (record.expiresAt <= now) return { ok: false as const, reason: "EXPIRED" as const };

    const updated = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (updated.count === 0) return { ok: false as const, reason: "USED" as const };

    // Restablecer por el enlace del correo prueba que la persona controla el buzón: la cuenta queda reclamada.
    await tx.user.update({
      where: { id: record.userId },
      // Quien recupera la cuenta anula también un cambio de correo que otra persona hubiera dejado pendiente.
      data: { passwordHash, failedLoginAttempts: 0, emailVerified: true, ...NO_PENDING_EMAIL },
    });
    // CR-07: la revocación va en la MISMA transacción: si falla, ni la contraseña cambia ni el enlace se consume.
    await tx.session.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now } });
    await tx.driverLocationDevice.deleteMany({ where: { userId: record.userId } });
    await audit({
      actorId: record.userId,
      actorRole: "USER",
      action: "auth.sessions.revoke_all",
      entity: "User",
      entityId: record.userId,
      after: { reason: "password-reset" },
    }, tx);
    await audit({
      actorId: record.userId,
      actorRole: "USER",
      action: "auth.password_reset_completed",
      entity: "User",
      entityId: record.userId,
    }, tx);
    return { ok: true as const, userId: record.userId };
  });

  return outcome;
}

/** Limpia tokens vencidos o revocados. Llamado desde el flujo de recuperación. */
export async function pruneStaleResetTokens() {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  await getDb().passwordResetToken.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date() } }, { createdAt: { lt: cutoff } }] },
  });
}
