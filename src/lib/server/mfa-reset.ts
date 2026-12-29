/**
 * Deja una cuenta sin segundo factor para que la persona registre un teléfono nuevo al volver a entrar. La contraseña
 * no cambia. Va dentro de la transacción del llamador, que ya autorizó el reinicio. SIN "use server".
 */
import type { Prisma } from "@/generated/prisma";
import { cutAccessWithin, NO_PENDING_EMAIL } from "@/lib/server/access-cut";
import { trySendMail } from "@/lib/server/mail";

/** `false`: la cuenta no tenía verificación en dos pasos activa y no se tocó nada. */
export async function resetMfaWithin(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  // La condición va en el propio borrado: de dos reinicios a la vez solo uno encuentra la fila activa.
  const removed = await tx.userMfaSecret.deleteMany({ where: { userId, verified: true } });
  if (removed.count === 0) return false;
  await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
  await tx.mfaChallenge.deleteMany({ where: { userId } });
  await tx.webauthnCredential.deleteMany({ where: { userId } });
  await tx.webauthnChallenge.deleteMany({ where: { userId } });
  await tx.user.update({ where: { id: userId }, data: { ...NO_PENDING_EMAIL } });
  await cutAccessWithin(tx, userId);
  return true;
}

/** Aviso a la persona afectada: si no lo pidió, puede reaccionar. Nunca frena el reinicio. */
export async function sendMfaResetNotice(to: string, requestedBy: string) {
  const text = [
    "Hola,",
    "",
    `${requestedBy} reinició la verificación en dos pasos de su cuenta y se cerraron sus sesiones.`,
    "La próxima vez que entre con su contraseña podrá registrar su teléfono nuevo.",
    "",
    "Si usted no lo pidió, cambie su contraseña y avise a su empresa o al soporte de NCI.",
    "",
    "NCI Automation",
  ].join("\n");
  await trySendMail(
    { to, subject: "Se reinició su verificación en dos pasos", text },
    { event: "mfa.reset_notice_failed", component: "mfa-reset" },
  );
}
