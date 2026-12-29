/**
 * Registrar un teléfono nuevo cuando el anterior se perdió (se entró con un código de recuperación). SIN "use server":
 * las acciones con sesión están en `mfa-actions.ts`.
 *
 * El secreto del teléfono viejo sigue valiendo hasta que el nuevo demuestre un código: mientras tanto el secreto nuevo
 * no se guarda en la base, viaja cifrado y firmado (AES-GCM) en un comprobante ligado a la cuenta y a la sesión.
 */
import type { Prisma } from "@/generated/prisma";
import { cutAccessWithin } from "@/lib/server/access-cut";
import { getDb } from "@/lib/server/db";
import { RECENT_IDENTITY_MINUTES } from "@/lib/server/mfa";
import { decryptSecret, encryptSecret, generateRecoveryCodes, hashRecoveryCode } from "@/lib/server/mfa-crypto";

const PROOF_PURPOSE = "recovery";
const TICKET_MINUTES = 10;

type Client = Pick<ReturnType<typeof getDb>, "mfaChallenge">;

/** Constancia de que en ESTA sesión se usó un código de recuperación. No cuenta como identidad reciente. */
export async function recordRecoveryProof(userId: string, sessionId: string, tx: Client = getDb()) {
  const now = new Date();
  await tx.mfaChallenge.create({ data: { userId, sessionId, purpose: PROOF_PURPOSE, expiresAt: now, completedAt: now } });
}

export async function hasRecentRecoveryProof(userId: string, sessionId: string): Promise<boolean> {
  const since = new Date(Date.now() - RECENT_IDENTITY_MINUTES * 60 * 1000);
  const proof = await getDb().mfaChallenge.findFirst({
    where: { userId, sessionId, purpose: PROOF_PURPOSE, completedAt: { gte: since } },
    select: { id: true },
  });
  return proof !== null;
}

type Ticket = { userId: string; sessionId: string; secret: string; expiresAt: number };

export function sealPhoneTicket(input: Omit<Ticket, "expiresAt">, now = Date.now()): string {
  const { encrypted, iv, authTag } = encryptSecret(JSON.stringify({ ...input, expiresAt: now + TICKET_MINUTES * 60 * 1000 }));
  return [iv, authTag, encrypted].join(".");
}

/** El secreto, solo si el comprobante es auténtico, de esta cuenta y sesión, y no venció. */
export function openPhoneTicket(ticket: string, expected: { userId: string; sessionId: string }, now = Date.now()): string | null {
  const [iv, authTag, encrypted, ...extra] = ticket.split(".");
  if (!iv || !authTag || !encrypted || extra.length > 0) return null;
  try {
    const data = JSON.parse(decryptSecret(encrypted, iv, authTag)) as Ticket;
    if (data.userId !== expected.userId || data.sessionId !== expected.sessionId || !(data.expiresAt > now)) return null;
    return data.secret;
  } catch {
    return null;
  }
}

/**
 * Cambia el teléfono: secreto nuevo, códigos de recuperación nuevos, sin llaves anteriores y sin otras sesiones.
 * La constancia de recuperación se gasta aquí: `null` si ya no estaba (doble envío o comprobante repetido).
 */
export async function replacePhoneWithin(
  tx: Prisma.TransactionClient,
  input: { userId: string; sessionId: string; secret: string; step: number },
): Promise<string[] | null> {
  const { userId, sessionId, secret, step } = input;
  const spent = await tx.mfaChallenge.deleteMany({ where: { userId, sessionId, purpose: PROOF_PURPOSE } });
  if (spent.count === 0) return null;

  const sealed = encryptSecret(secret);
  const updated = await tx.userMfaSecret.updateMany({
    where: { userId, verified: true },
    data: { encryptedSecret: sealed.encrypted, iv: sealed.iv, authTag: sealed.authTag, verifiedAt: new Date(), lastTotpStep: step },
  });
  if (updated.count === 0) return null;

  const recoveryCodes = generateRecoveryCodes();
  await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
  await tx.mfaRecoveryCode.createMany({ data: recoveryCodes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) })) });
  // ADR-074: las llaves se suman a un autenticador concreto; con uno nuevo se empiezan de cero.
  await tx.webauthnCredential.deleteMany({ where: { userId } });
  await tx.webauthnChallenge.deleteMany({ where: { userId } });
  await cutAccessWithin(tx, userId, { keepSessionId: sessionId });
  return recoveryCodes;
}
