import type { Prisma } from "@/generated/prisma";

/**
 * Deja en blanco una cuenta que nadie reclamó antes de entregarla como cuenta de propietario (ADR-061, SEG-01):
 * contraseña inutilizable, sin autenticador, llaves de acceso ni códigos de recuperación, sin desafíos MFA, sin enlaces de
 * restablecimiento vivos y sin sesiones. Quien tuviera acceso porque eligió la contraseña lo pierde; la persona
 * define la suya con el enlace del correo de bienvenida.
 *
 * Va dentro de la transacción del llamador. Archivo SIN "use server".
 */
export async function resetUnclaimedAccount(
  tx: Prisma.TransactionClient,
  userId: string,
  unusablePasswordHash: string,
) {
  const now = new Date();
  const user = await tx.user.update({
    where: { id: userId },
    data: { passwordHash: unusablePasswordHash, failedLoginAttempts: 0 },
  });
  await tx.userMfaSecret.deleteMany({ where: { userId } });
  await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
  await tx.mfaChallenge.deleteMany({ where: { userId } });
  await tx.driverLocationDevice.deleteMany({ where: { userId } });
  await tx.webauthnCredential.deleteMany({ where: { userId } });
  await tx.webauthnChallenge.deleteMany({ where: { userId } });
  await tx.passwordResetToken.updateMany({
    where: { userId, usedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  await tx.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now },
  });
  return user;
}
