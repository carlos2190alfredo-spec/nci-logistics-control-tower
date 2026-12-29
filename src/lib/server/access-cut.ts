/**
 * Cierra todo lo que da acceso a una cuenta sin tocar la contraseña: sesiones y teléfonos vinculados. Va DENTRO de la
 * transacción del cambio que lo provoca (reinicio de la verificación en dos pasos, cambio de correo o de teléfono).
 * Archivo SIN "use server": recibe un `userId` y no comprueba quién llama.
 */
import type { Prisma } from "@/generated/prisma";

export async function cutAccessWithin(tx: Prisma.TransactionClient, userId: string, options: { keepSessionId?: string } = {}) {
  await tx.session.updateMany({
    where: { userId, revokedAt: null, ...(options.keepSessionId ? { id: { not: options.keepSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
  await tx.driverLocationDevice.deleteMany({ where: { userId } });
}

/** Un cambio de correo que aún no se confirmó queda anulado: se usa al recuperar o proteger la cuenta. */
export const NO_PENDING_EMAIL = { pendingEmail: null, pendingEmailTokenHash: null, pendingEmailExpiresAt: null } as const;
