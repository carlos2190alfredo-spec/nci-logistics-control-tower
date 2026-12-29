"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import {
  getPartialSession,
  promoteSessionToMfaVerified,
  requireAuthenticatedUser,
  requiresMfaForRole,
  revokeOtherSessions,
} from "@/lib/server/auth";
import {
  deactivateMfa,
  hasRecentIdentity,
  recordIdentityVerification,
  regenerateRecoveryCodes,
  setupMfaSecret,
  userHasMfaActive,
  verifyAndActivateMfa,
  verifyMfaCode,
  verifyRecoveryCode,
} from "@/lib/server/mfa";
import { verifyPassword } from "@/lib/server/crypto";
import { resolveHomePath } from "@/lib/server/home-path";
import { trySendMail } from "@/lib/server/mail";
import { generateTotpSecret, generateTotpUri, matchTotpStep } from "@/lib/server/mfa-crypto";
import { hasRecentRecoveryProof, openPhoneTicket, recordRecoveryProof, replacePhoneWithin, sealPhoneTicket } from "@/lib/server/mfa-replace";
import { getDb } from "@/lib/server/db";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { audit } from "@/lib/server/audit";
import { personAuditScopes } from "@/lib/server/person-tenants";
import { logger } from "@/lib/server/logger";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

const totpSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

const recoverySchema = z.object({
  code: z.string().min(10),
});

const TOO_MANY_ATTEMPTS = "Demasiados intentos. Espere unos minutos.";

/** Tope de intentos de contraseña y código sobre la propia cuenta (SEG-07): una sesión robada no puede probar sin fin. */
async function tooManyAccountAttempts(userId: string) {
  const rate = await enforceRateLimit({ scope: "auth.mfa.manage", key: userId, limit: 10, windowSeconds: 900 });
  if (!rate.allowed) logger.warn("mfa manage rate limited", { userId });
  return !rate.allowed;
}

export async function verifyMfaLoginAction(_: { error: string } | null, formData: FormData) {
  const session = await getPartialSession();
  if (!session) redirect("/login");
  if (session.authLevel !== "PARTIAL_MFA_PENDING") redirect("/login");

  const userRate = await enforceRateLimit({
    scope: "auth.mfa.verify",
    key: session.userId,
    limit: 10,
    windowSeconds: 900,
  });
  if (!userRate.allowed) {
    logger.warn("mfa verify rate limited", { userId: session.userId });
    return { error: "Demasiados intentos. Espere unos minutos." };
  }

  const codeRaw = formData.get("code");
  const isRecoveryCode = formData.get("useRecovery") === "true";

  if (isRecoveryCode) {
    const parsed = recoverySchema.safeParse({ code: codeRaw });
    if (!parsed.success) return { error: "Código de recuperación inválido." };

    const result = await verifyRecoveryCode(session.userId, parsed.data.code);
    if (!result.valid) {
      await audit({
        actorId: session.userId,
        actorRole: "USER",
        action: "mfa.recovery_code_failed",
        entity: "Session",
        entityId: session.id,
      });
      return { error: "Código de recuperación inválido o ya utilizado." };
    }

    await promoteSessionToMfaVerified(session.id, async (tx) => {
      await recordRecoveryProof(session.userId, session.id, tx);
      await audit({
        actorId: session.userId,
        actorRole: "USER",
        action: "mfa.login_verified_recovery",
        entity: "Session",
        entityId: session.id,
        after: { remainingCodes: result.remainingCodes },
      }, tx);
    });

    // Quien usa un código de recuperación suele haber perdido el teléfono: se le ofrece registrar el nuevo.
    redirect("/account/security/mfa/nuevo-telefono");
  }

  const parsed = totpSchema.safeParse({ code: codeRaw });
  if (!parsed.success) return { error: "Ingrese un código de 6 dígitos." };

  const result = await verifyMfaCode(session.userId, parsed.data.code);
  if (!result.valid) {
    await audit({
      actorId: session.userId,
      actorRole: "USER",
      action: "mfa.login_code_failed",
      entity: "Session",
      entityId: session.id,
    });
    return { error: "Código incorrecto o ya usado. Espere el siguiente e intente de nuevo." };
  }

  await promoteSessionToMfaVerified(session.id, (tx) =>
    audit({
      actorId: session.userId,
      actorRole: "USER",
      action: "mfa.login_verified",
      entity: "Session",
      entityId: session.id,
    }, tx),
  );

  redirect(await resolveHomePath(session.userId));
}

export async function setupMfaAction() {
  const user = await requireAuthenticatedUser();
  const result = await setupMfaSecret(user.id, user.email);
  if ("error" in result) return { error: "MFA ya está activado." };
  return { secret: result.secret, uri: result.uri };
}

export async function activateMfaAction(_: { error: string } | { recoveryCodes: string[] } | null, formData: FormData) {
  const user = await requireAuthenticatedUser();

  const parsed = totpSchema.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { error: "Ingrese un código de 6 dígitos." };
  // Un segundo factor nuevo sirve después para confirmar la identidad: una sesión abierta y ajena no puede ponerse uno.
  if (await requireRecentIdentity()) return { error: "Por seguridad, recargue la página y confirme que es usted." };
  if (await tooManyAccountAttempts(user.id)) return { error: TOO_MANY_ATTEMPTS };

  const result = await verifyAndActivateMfa(user.id, parsed.data.code);
  if ("error" in result) {
    if (result.error === "INVALID_CODE") return { error: "Código incorrecto. Intente de nuevo." };
    if (result.error === "MFA_ALREADY_ACTIVE") return { error: "MFA ya está activado." };
    return { error: "Error al activar MFA." };
  }

  // SEG-05: quien entró antes de que se activara el segundo factor (justo el motivo habitual para activarlo) queda
  // fuera; la sesión actual pasa a MFA verificado porque acaba de demostrar el código.
  const session = await getPartialSession();
  if (session) {
    await revokeOtherSessions(user.id, session.id);
    await promoteSessionToMfaVerified(session.id);
  }

  return { recoveryCodes: result.recoveryCodes };
}

export async function deactivateMfaAction(_: { error: string } | { ok: boolean } | null, formData: FormData) {
  const user = await requireAuthenticatedUser();

  const password = formData.get("password");
  if (!password || typeof password !== "string") return { error: "Ingrese su contraseña." };
  if (await tooManyAccountAttempts(user.id)) return { error: TOO_MANY_ATTEMPTS };

  const dbUser = await getDb().user.findUnique({ where: { id: user.id } });
  if (!dbUser) return { error: "Error interno." };

  const validPassword = await verifyPassword(dbUser.passwordHash, password);
  if (!validPassword) return { error: "Contraseña incorrecta." };

  const code = formData.get("code");
  if (!code || typeof code !== "string") return { error: "Ingrese un código TOTP." };

  const mfaResult = await verifyMfaCode(user.id, code);
  if (!mfaResult.valid) return { error: "Código TOTP incorrecto o ya usado. Espere el siguiente." };

  const result = await deactivateMfa(user.id);
  if ("error" in result) return { error: "MFA no está activado." };
  await rememberIdentity(user.id);

  return { ok: true };
}

export async function regenerateCodesAction(_: { error: string } | { recoveryCodes: string[] } | null, formData: FormData) {
  const user = await requireAuthenticatedUser();

  const password = formData.get("password");
  if (!password || typeof password !== "string") return { error: "Ingrese su contraseña." };
  if (await tooManyAccountAttempts(user.id)) return { error: TOO_MANY_ATTEMPTS };

  const dbUser = await getDb().user.findUnique({ where: { id: user.id } });
  if (!dbUser) return { error: "Error interno." };

  const validPassword = await verifyPassword(dbUser.passwordHash, password);
  if (!validPassword) return { error: "Contraseña incorrecta." };

  const code = formData.get("code");
  if (!code || typeof code !== "string") return { error: "Ingrese un código TOTP." };

  const mfaResult = await verifyMfaCode(user.id, code);
  if (!mfaResult.valid) return { error: "Código TOTP incorrecto o ya usado. Espere el siguiente." };

  const result = await regenerateRecoveryCodes(user.id);
  if ("error" in result) return { error: "MFA no está activado." };
  await rememberIdentity(user.id);

  return { recoveryCodes: result.recoveryCodes };
}

export async function getMfaStatusAction() {
  const user = await requireAuthenticatedUser();
  const hasMfa = await userHasMfaActive(user.id);
  const requiresMfa = await requiresMfaForRole(user.id);

  let remainingCodes = 0;
  if (hasMfa) {
    remainingCodes = await getDb().mfaRecoveryCode.count({
      where: { userId: user.id, usedAt: null },
    });
  }

  return { hasMfa, requiresMfa, remainingCodes };
}

/** Contraseña y código recién comprobados: no hace falta volver a pedirlos para una acción delicada. */
async function rememberIdentity(userId: string) {
  const session = await getPartialSession();
  if (session) await recordIdentityVerification(userId, session.id, "reauth");
}

/**
 * Vuelve a confirmar la identidad en esta sesión (ADR-019, ADR-078). Con segundo factor: el código del autenticador o
 * un código de recuperación (la llave va por `passkey-actions.ts`). Sin él: la contraseña.
 */
export async function requireRecentMfaOrPasswordAction(_: unknown, formData: FormData) {
  const user = await requireAuthenticatedUser();
  const session = await getPartialSession();
  if (!session) redirect("/login");
  if (await hasRecentIdentity(user.id, session.id)) return { ok: true as const };

  const hasMfa = await userHasMfaActive(user.id);
  const value = String(formData.get(hasMfa ? "code" : "password") ?? "");
  if (!value) return { error: hasMfa ? "Ingrese su código." : "Ingrese su contraseña." };
  if (await tooManyAccountAttempts(user.id)) return { error: TOO_MANY_ATTEMPTS };

  let valid: boolean;
  if (hasMfa) {
    const code = value.trim();
    valid = /^\d{6}$/.test(code)
      ? (await verifyMfaCode(user.id, code)).valid
      : (await verifyRecoveryCode(user.id, code)).valid;
  } else {
    const account = await getDb().user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    valid = account !== null && (await verifyPassword(account.passwordHash, value));
  }
  if (!valid) {
    await audit({ actorId: user.id, actorRole: "USER", action: "mfa.reauth_failed", entity: "User", entityId: user.id });
    return {
      error: hasMfa
        ? "Código incorrecto o ya usado. Espere el siguiente (hasta 30 segundos) e intente de nuevo."
        : "Contraseña incorrecta.",
    };
  }

  await getDb().$transaction(async (tx) => {
    await recordIdentityVerification(user.id, session.id, "reauth", tx);
    await audit({
      actorId: user.id,
      actorRole: "USER",
      action: "auth.identity_confirmed",
      entity: "Session",
      entityId: session.id,
      after: { method: hasMfa ? "mfa" : "password" },
    }, tx);
  });
  return { ok: true as const };
}

const NEEDS_RECOVERY_CODE = "Escriba uno de sus códigos de recuperación.";

/**
 * Primer paso para cambiar de teléfono: contraseña y, si no se acaba de entrar con un código de recuperación, uno de
 * esos códigos. Devuelve el secreto nuevo y su comprobante; todavía no cambia nada.
 */
export async function startPhoneReplacementAction(_: unknown, formData: FormData) {
  const user = await requireAuthenticatedUser();
  const session = await getPartialSession();
  if (!session) redirect("/login");
  if (!(await userHasMfaActive(user.id))) return { error: "Su cuenta no tiene la verificación en dos pasos activada." };
  if (await tooManyAccountAttempts(user.id)) return { error: TOO_MANY_ATTEMPTS };

  const password = String(formData.get("password") ?? "");
  if (!password) return { error: "Ingrese su contraseña." };
  const account = await getDb().user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
  if (!account || !(await verifyPassword(account.passwordHash, password))) return { error: "Contraseña incorrecta." };

  if (!(await hasRecentRecoveryProof(user.id, session.id))) {
    const code = String(formData.get("recoveryCode") ?? "").trim();
    if (!code) return { error: NEEDS_RECOVERY_CODE };
    if (!(await verifyRecoveryCode(user.id, code)).valid) {
      await audit({ actorId: user.id, actorRole: "USER", action: "mfa.reauth_failed", entity: "User", entityId: user.id });
      return { error: "Código de recuperación inválido o ya utilizado." };
    }
    await recordRecoveryProof(user.id, session.id);
  }

  const secret = generateTotpSecret();
  return {
    secret,
    uri: generateTotpUri(secret, user.email),
    ticket: sealPhoneTicket({ userId: user.id, sessionId: session.id, secret }),
  };
}

/** Segundo paso: un código del teléfono nuevo. Recién entonces deja de valer el anterior. */
export async function confirmPhoneReplacementAction(_: unknown, formData: FormData) {
  const user = await requireAuthenticatedUser();
  const session = await getPartialSession();
  if (!session) redirect("/login");

  const parsed = totpSchema.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { error: "Ingrese un código de 6 dígitos." };
  if (await tooManyAccountAttempts(user.id)) return { error: TOO_MANY_ATTEMPTS };

  const restart = "Pasó demasiado tiempo. Recargue la página y empiece de nuevo.";
  const secret = openPhoneTicket(String(formData.get("ticket") ?? ""), { userId: user.id, sessionId: session.id });
  if (!secret || !(await hasRecentRecoveryProof(user.id, session.id))) return { error: restart };
  const step = matchTotpStep(secret, parsed.data.code);
  if (step === null) return { error: "Código incorrecto. Revise el del teléfono nuevo e intente de nuevo." };

  const recoveryCodes = await getDb().$transaction(async (tx) => {
    const codes = await replacePhoneWithin(tx, { userId: user.id, sessionId: session.id, secret, step });
    if (!codes) return null;
    await recordIdentityVerification(user.id, session.id, "reauth", tx);
    // Cada empresa de la persona lo ve en su auditoría: desde ahora entra con otro teléfono.
    for (const tenantId of await personAuditScopes(tx, user.id)) {
      await audit({ tenantId, actorId: user.id, actorRole: "USER", action: "mfa.phone_replaced", entity: "User", entityId: user.id }, tx);
    }
    return codes;
  });
  if (!recoveryCodes) return { error: restart };

  await trySendMail(
    {
      to: user.email,
      subject: "Se registró un teléfono nuevo en su cuenta",
      text: [
        "Hola,",
        "",
        "Se registró un teléfono nuevo para la verificación en dos pasos de su cuenta y se cerraron las demás sesiones.",
        "Si no fue usted, cambie su contraseña y avise a su empresa o al soporte de NCI.",
      ].join("\n"),
    },
    { event: "mfa.phone_replaced_notice_failed", component: "mfa" },
  );
  return { recoveryCodes };
}
