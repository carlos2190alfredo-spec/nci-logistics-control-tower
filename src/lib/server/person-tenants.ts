/**
 * Las empresas de una persona (equipo o portal, activas o no): un cambio en su cuenta global (nombre, teléfono) se
 * anota en la auditoría de cada una, porque en todas cambia cómo se ve o se protege. `[null]` si no tiene ninguna.
 * SIN "use server": recibe un `userId` y no comprueba quién llama.
 */
import type { Prisma } from "@/generated/prisma";

export async function personAuditScopes(tx: Prisma.TransactionClient, userId: string): Promise<(string | null)[]> {
  const [team, portal] = await Promise.all([
    tx.tenantMembership.findMany({ where: { userId }, select: { tenantId: true } }),
    tx.customerMembership.findMany({ where: { userId }, select: { tenantId: true } }),
  ]);
  const ids = [...new Set([...team, ...portal].map((row) => row.tenantId))];
  return ids.length ? ids : [null];
}
