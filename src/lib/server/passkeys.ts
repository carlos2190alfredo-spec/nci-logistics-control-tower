/**
 * Llaves de acceso (huella, cara o llave de seguridad) como segundo factor adicional al TOTP (ADR-074).
 *
 * SIN "use server" (SEG-02): reciben `userId` y `sessionId` ya verificados; las acciones con sesión están en
 * `passkey-actions.ts`.
 *
 * Repetición: cada desafío queda ligado a la cuenta, la sesión y el propósito, vence en 5 minutos y se consume
 * ANTES de verificar la respuesta, con una sola actualización condicional. El contador de la llave solo avanza.
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  PASSKEY_CHALLENGE_TTL_MS,
  PASSKEY_MAX_PER_USER,
  PASSKEY_RP_NAME,
  relyingParty,
} from "@/lib/domain/passkeys";
import { getAppBaseUrl } from "@/lib/server/app-url";
import { audit, auditAccessCut } from "@/lib/server/audit";
import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";

type Purpose = "register" | "login" | "reauth";
type Account = { userId: string; sessionId: string };

const party = () => relyingParty(getAppBaseUrl());

async function hasTotp(userId: string) {
  const secret = await getDb().userMfaSecret.findUnique({ where: { userId }, select: { verified: true } });
  return secret?.verified === true;
}

/** Solo vale el último desafío pedido por esta sesión para este propósito. */
async function saveChallenge({ userId, sessionId }: Account, purpose: Purpose, challenge: string) {
  const db = getDb();
  await db.$transaction([
    db.webauthnChallenge.deleteMany({ where: { userId, sessionId, purpose } }),
    db.webauthnChallenge.create({
      data: { userId, sessionId, purpose, challenge, expiresAt: new Date(Date.now() + PASSKEY_CHALLENGE_TTL_MS) },
    }),
  ]);
}

async function claimChallenge({ userId, sessionId }: Account, purpose: Purpose): Promise<string | null> {
  const db = getDb();
  const now = new Date();
  const row = await db.webauthnChallenge.findFirst({
    where: { userId, sessionId, purpose, usedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return null;
  const claimed = await db.webauthnChallenge.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
  return claimed.count === 1 ? row.challenge : null;
}

export async function listPasskeys(userId: string) {
  return getDb().webauthnCredential.findMany({
    where: { userId },
    select: { id: true, name: true, createdAt: true, lastUsedAt: true, backedUp: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function countPasskeys(userId: string): Promise<number> {
  return getDb().webauthnCredential.count({ where: { userId } });
}

export async function startPasskeyRegistration(input: Account & { userName: string }) {
  if (!(await hasTotp(input.userId))) return { ok: false as const, error: "MFA_NOT_ACTIVE" as const };
  const existing = await getDb().webauthnCredential.findMany({
    where: { userId: input.userId },
    select: { credentialId: true, transports: true },
  });
  if (existing.length >= PASSKEY_MAX_PER_USER) return { ok: false as const, error: "LIMIT" as const };

  const options = await generateRegistrationOptions({
    rpName: PASSKEY_RP_NAME,
    rpID: party().rpID,
    userName: input.userName,
    userID: new TextEncoder().encode(input.userId),
    attestationType: "none",
    excludeCredentials: existing.map((row) => ({ id: row.credentialId, transports: row.transports as AuthenticatorTransport[] })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });
  await saveChallenge(input, "register", options.challenge);
  return { ok: true as const, options };
}

export async function finishPasskeyRegistration(input: Account & { name: string; response: RegistrationResponseJSON }) {
  const challenge = await claimChallenge(input, "register");
  if (!challenge) return { ok: false as const, error: "CHALLENGE" as const };
  if (!(await hasTotp(input.userId))) return { ok: false as const, error: "MFA_NOT_ACTIVE" as const };

  const { rpID, origin } = party();
  let info: Awaited<ReturnType<typeof verifyRegistrationResponse>>["registrationInfo"];
  try {
    const verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: false,
    });
    info = verification.verified ? verification.registrationInfo : undefined;
  } catch (error) {
    logger.warn("passkey registration rejected", { userId: input.userId, reason: error instanceof Error ? error.message : "unknown" });
  }
  if (!info) return { ok: false as const, error: "INVALID" as const };

  const db = getDb();
  if (await db.webauthnCredential.findUnique({ where: { credentialId: info.credential.id }, select: { id: true } })) {
    return { ok: false as const, error: "DUPLICATE" as const };
  }
  // La llave y su constancia se guardan juntas: no queda una puerta nueva sin rastro.
  const created = await db.$transaction(async (tx) => {
    const credential = await tx.webauthnCredential.create({
      data: {
        userId: input.userId,
        credentialId: info.credential.id,
        publicKey: new Uint8Array(info.credential.publicKey),
        counter: BigInt(info.credential.counter),
        transports: info.credential.transports ?? [],
        backedUp: info.credentialBackedUp,
        name: input.name,
      },
      select: { id: true },
    });
    await audit({
      actorId: input.userId,
      actorRole: "USER",
      action: "mfa.passkey_registered",
      entity: "WebauthnCredential",
      entityId: credential.id,
      after: { name: input.name, backedUp: info.credentialBackedUp },
    }, tx);
    return credential;
  });
  return { ok: true as const, id: created.id };
}

/** `null` si la cuenta no tiene llaves. */
export async function startPasskeyAuthentication(input: Account, purpose: "login" | "reauth" = "login") {
  const credentials = await getDb().webauthnCredential.findMany({
    where: { userId: input.userId },
    select: { credentialId: true, transports: true },
  });
  if (credentials.length === 0) return null;

  const options = await generateAuthenticationOptions({
    rpID: party().rpID,
    allowCredentials: credentials.map((row) => ({ id: row.credentialId, transports: row.transports as AuthenticatorTransport[] })),
    userVerification: "preferred",
  });
  await saveChallenge(input, purpose, options.challenge);
  return options;
}

export async function finishPasskeyAuthentication(
  input: Account & { response: AuthenticationResponseJSON },
  purpose: "login" | "reauth" = "login",
) {
  const challenge = await claimChallenge(input, purpose);
  if (!challenge) return { ok: false as const, error: "CHALLENGE" as const };

  const db = getDb();
  const stored = await db.webauthnCredential.findFirst({
    where: { userId: input.userId, credentialId: input.response.id },
  });
  if (!stored) return { ok: false as const, error: "UNKNOWN" as const };

  const { rpID, origin } = party();
  let newCounter: number | null = null;
  try {
    const verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: false,
      credential: {
        id: stored.credentialId,
        publicKey: new Uint8Array(stored.publicKey),
        counter: Number(stored.counter),
        transports: stored.transports as AuthenticatorTransport[],
      },
    });
    if (verification.verified) newCounter = verification.authenticationInfo.newCounter;
  } catch (error) {
    logger.warn("passkey assertion rejected", { userId: input.userId, reason: error instanceof Error ? error.message : "unknown" });
  }
  if (newCounter === null) return { ok: false as const, error: "INVALID" as const };

  const updated = await db.webauthnCredential.updateMany({
    where: { id: stored.id, counter: stored.counter },
    data: { counter: BigInt(newCounter), lastUsedAt: new Date() },
  });
  return updated.count === 1 ? { ok: true as const, passkeyId: stored.id } : { ok: false as const, error: "INVALID" as const };
}

/** Quita una llave de la propia cuenta. `null` si no era suya. */
export async function removePasskey(userId: string, passkeyId: string): Promise<{ name: string } | null> {
  const db = getDb();
  const passkey = await db.webauthnCredential.findFirst({ where: { id: passkeyId, userId }, select: { id: true, name: true } });
  if (!passkey) return null;
  const deleted = await db.webauthnCredential.deleteMany({ where: { id: passkey.id, userId } });
  if (deleted.count === 0) return null;
  await auditAccessCut({
    actorId: userId,
    actorRole: "USER",
    action: "mfa.passkey_removed",
    entity: "WebauthnCredential",
    entityId: passkey.id,
    before: { name: passkey.name },
  });
  return { name: passkey.name };
}
