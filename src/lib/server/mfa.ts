/**
 * Lógica de dominio del MFA. SIN "use server" (SEG-02): un módulo "use server" publica cada export como endpoint que
 * recibe `userId` sin comprobar sesión. Las acciones públicas, con sesión, están en `mfa-actions.ts`; una prueba
 * estática mantiene esa regla (`use-server-surface.test.ts`).
 */
import { getDb } from "@/lib/server/db";
import { audit } from "@/lib/server/audit";
import { logger } from "@/lib/server/logger";
import {
  encryptSecret,
  decryptSecret,
  generateTotpSecret,
  generateTotpUri,
  matchTotpStep,
  generateRecoveryCodes,
  hashRecoveryCode,
} from "@/lib/server/mfa-crypto";

const CHALLENGE_TTL_MINUTES = 5;
const CHALLENGE_MAX_ATTEMPTS = 5;

export async function setupMfaSecret(userId: string, userEmail: string) {
  const db = getDb();

  const existing = await db.userMfaSecret.findUnique({ where: { userId } });
  if (existing?.verified) {
    return { error: "MFA_ALREADY_ACTIVE" as const };
  }

  if (existing && !existing.verified) {
    await db.userMfaSecret.delete({ where: { userId } });
  }

  const secret = generateTotpSecret();
  const { encrypted, iv, authTag } = encryptSecret(secret);

  await db.userMfaSecret.create({
    data: {
      userId,
      encryptedSecret: encrypted,
      iv,
      authTag,
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      verified: false,
    },
  });

  const uri = generateTotpUri(secret, userEmail);
  return { secret, uri };
}

export async function verifyAndActivateMfa(userId: string, code: string) {
  const db = getDb();

  const mfaSecret = await db.userMfaSecret.findUnique({ where: { userId } });
  if (!mfaSecret) return { error: "MFA_NOT_SETUP" as const };
  if (mfaSecret.verified) return { error: "MFA_ALREADY_ACTIVE" as const };

  const secret = decryptSecret(mfaSecret.encryptedSecret, mfaSecret.iv, mfaSecret.authTag);
  const step = matchTotpStep(secret, code);
  if (step === null) return { error: "INVALID_CODE" as const };

  const recoveryCodes = generateRecoveryCodes();
  const codeHashes = recoveryCodes.map((c) => ({
    userId,
    codeHash: hashRecoveryCode(c),
  }));

  const activated = await db.$transaction(async (tx) => {
    // Con dos activaciones a la vez solo una cambia la fila; la otra no crea un segundo juego de códigos. El código
    // usado queda canjeado (ADR-076).
    const claimed = await tx.userMfaSecret.updateMany({
      where: { id: mfaSecret.id, verified: false },
      data: { verified: true, verifiedAt: new Date(), lastTotpStep: step },
    });
    if (claimed.count === 0) return false;
    await tx.mfaRecoveryCode.createMany({ data: codeHashes });
    // ADR-074: un TOTP nuevo empieza sin llaves; ninguna que se colara mientras estaba apagado revive.
    await tx.webauthnCredential.deleteMany({ where: { userId } });
    await tx.webauthnChallenge.deleteMany({ where: { userId } });
    await audit({
      actorId: userId,
      actorRole: "USER",
      action: "mfa.activated",
      entity: "UserMfaSecret",
      entityId: mfaSecret.id,
    }, tx);
    return true;
  });
  if (!activated) return { error: "MFA_ALREADY_ACTIVE" as const };

  return { recoveryCodes };
}

/**
 * Comprueba el código y lo canjea: un código aceptado no vuelve a servir para la cuenta, ni uno anterior a él
 * (RFC 6238 §5.2, ADR-076). Quien llame no debe comprobar el código por otra vía.
 */
export async function verifyMfaCode(userId: string, code: string): Promise<{ valid: boolean }> {
  const db = getDb();
  const mfaSecret = await db.userMfaSecret.findUnique({ where: { userId } });
  if (!mfaSecret?.verified) return { valid: false };

  const secret = decryptSecret(mfaSecret.encryptedSecret, mfaSecret.iv, mfaSecret.authTag);
  const step = matchTotpStep(secret, code);
  if (step === null) return { valid: false };

  // Canje atómico, como en los códigos de recuperación: la condición se vuelve a evaluar con la fila bloqueada, así
  // que de varias peticiones simultáneas solo una avanza el paso.
  const claimed = await db.userMfaSecret.updateMany({
    where: { id: mfaSecret.id, verified: true, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] },
    data: { lastTotpStep: step },
  });
  if (claimed.count === 0) {
    logger.warn("mfa totp code already used", { userId });
    return { valid: false };
  }
  return { valid: true };
}

export async function verifyRecoveryCode(userId: string, code: string): Promise<{ valid: boolean; remainingCodes: number }> {
  const db = getDb();
  const codeHash = hashRecoveryCode(code);

  const existing = await db.mfaRecoveryCode.findUnique({
    where: { userId_codeHash: { userId, codeHash } },
  });

  if (!existing || existing.usedAt) {
    const remaining = await db.mfaRecoveryCode.count({ where: { userId, usedAt: null } });
    return { valid: false, remainingCodes: remaining };
  }

  // SEG-07: canje atómico. Con dos peticiones simultáneas solo una cambia la fila (`usedAt` sigue nulo en la
  // condición); la otra recibe 0 filas y se rechaza.
  const claimed = await db.$transaction(async (tx) => {
    const result = await tx.mfaRecoveryCode.updateMany({
      where: { id: existing.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (result.count === 0) return false;
    await audit({
      actorId: userId,
      actorRole: "USER",
      action: "mfa.recovery_code_used",
      entity: "MfaRecoveryCode",
      entityId: existing.id,
    }, tx);
    return true;
  });
  if (!claimed) {
    const remaining = await db.mfaRecoveryCode.count({ where: { userId, usedAt: null } });
    return { valid: false, remainingCodes: remaining };
  }

  const remaining = await db.mfaRecoveryCode.count({ where: { userId, usedAt: null } });
  return { valid: true, remainingCodes: remaining };
}

export async function deactivateMfa(userId: string) {
  const db = getDb();

  const mfaSecret = await db.userMfaSecret.findUnique({ where: { userId } });
  if (!mfaSecret?.verified) return { error: "MFA_NOT_ACTIVE" as const };

  await db.$transaction(async (tx) => {
    await tx.userMfaSecret.delete({ where: { userId } });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaChallenge.deleteMany({ where: { userId } });
    // ADR-074: las llaves son un segundo factor añadido al TOTP; sin él no quedan.
    await tx.webauthnCredential.deleteMany({ where: { userId } });
    await tx.webauthnChallenge.deleteMany({ where: { userId } });
    await audit({
      actorId: userId,
      actorRole: "USER",
      action: "mfa.deactivated",
      entity: "User",
      entityId: userId,
    }, tx);
  });

  return { ok: true };
}

export async function regenerateRecoveryCodes(userId: string) {
  const db = getDb();

  const mfaSecret = await db.userMfaSecret.findUnique({ where: { userId } });
  if (!mfaSecret?.verified) return { error: "MFA_NOT_ACTIVE" as const };

  const recoveryCodes = generateRecoveryCodes();
  const codeHashes = recoveryCodes.map((c) => ({
    userId,
    codeHash: hashRecoveryCode(c),
  }));

  await db.$transaction(async (tx) => {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({ data: codeHashes });
    await audit({
      actorId: userId,
      actorRole: "USER",
      action: "mfa.recovery_codes_regenerated",
      entity: "User",
      entityId: userId,
    }, tx);
  });

  return { recoveryCodes };
}

export async function userHasMfaActive(userId: string): Promise<boolean> {
  const mfaSecret = await getDb().userMfaSecret.findUnique({ where: { userId } });
  return mfaSecret?.verified === true;
}

export async function getRemainingRecoveryCodes(userId: string): Promise<number> {
  return getDb().mfaRecoveryCode.count({ where: { userId, usedAt: null } });
}

export async function createMfaChallenge(userId: string, sessionId: string, purpose: string) {
  const db = getDb();
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MINUTES * 60 * 1000);

  const challenge = await db.mfaChallenge.create({
    data: { userId, sessionId, purpose, expiresAt, maxAttempts: CHALLENGE_MAX_ATTEMPTS },
  });

  return challenge;
}

export async function consumeMfaChallenge(challengeId: string, userId: string): Promise<{ ok: boolean; error?: string }> {
  const db = getDb();
  const challenge = await db.mfaChallenge.findFirst({
    where: { id: challengeId, userId },
  });

  if (!challenge) return { ok: false, error: "CHALLENGE_NOT_FOUND" };
  if (challenge.completedAt) return { ok: false, error: "CHALLENGE_ALREADY_COMPLETED" };
  if (challenge.expiresAt < new Date()) return { ok: false, error: "CHALLENGE_EXPIRED" };
  if (challenge.attempts >= challenge.maxAttempts) return { ok: false, error: "CHALLENGE_MAX_ATTEMPTS" };

  await db.mfaChallenge.update({
    where: { id: challengeId },
    data: { completedAt: new Date() },
  });

  return { ok: true };
}

export async function incrementChallengeAttempts(challengeId: string): Promise<{ exhausted: boolean }> {
  const db = getDb();
  const challenge = await db.mfaChallenge.update({
    where: { id: challengeId },
    data: { attempts: { increment: 1 } },
  });
  return { exhausted: challenge.attempts >= challenge.maxAttempts };
}

/** Cuánto vale haber demostrado la identidad antes de volver a pedirla (ADR-019, ADR-078). */
export const RECENT_IDENTITY_MINUTES = 15;

/**
 * Deja constancia de que en ESTA sesión se acaba de demostrar la identidad: al entrar (contraseña y, si la cuenta lo
 * usa, segundo factor) o al volver a confirmarla. Quien llame debe haber comprobado la prueba antes.
 */
export async function recordIdentityVerification(
  userId: string,
  sessionId: string,
  purpose: "login" | "reauth",
  tx: Pick<ReturnType<typeof getDb>, "mfaChallenge"> = getDb(),
) {
  const now = new Date();
  await tx.mfaChallenge.create({
    data: { userId, sessionId, purpose, expiresAt: now, completedAt: now },
  });
}

/** Solo cuenta la sesión que pregunta: lo confirmado en otra sesión de la misma cuenta no sirve (SEG-08). */
export async function hasRecentIdentity(userId: string, sessionId: string): Promise<boolean> {
  const since = new Date(Date.now() - RECENT_IDENTITY_MINUTES * 60 * 1000);
  const recent = await getDb().mfaChallenge.findFirst({
    where: { userId, sessionId, completedAt: { gte: since }, purpose: { in: ["login", "reauth"] } },
    select: { id: true },
  });
  return recent !== null;
}
