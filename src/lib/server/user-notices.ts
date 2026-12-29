import type { Prisma } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";

/**
 * Avisos dentro de la plataforma para una persona (tabla `user_notices`). Sin "use server": no es un endpoint; la
 * empresa y la persona llegan verificadas del servidor, nunca del navegador.
 */
export type UserNoticeInput = {
  tenantId: string;
  userId: string;
  /** Clave corta y estable del tipo de aviso, p. ej. "evidence_rejected". */
  kind: string;
  title: string;
  body?: string | null;
  /** Ruta interna a la que lleva el aviso; cualquier otra cosa se descarta. */
  href?: string | null;
  /** Con la misma clave no se repite: el aviso anterior se actualiza y vuelve a quedar sin leer. */
  dedupeKey?: string | null;
};

/** Se puede llamar dentro de la transacción del cambio que origina el aviso, pasando `tx`. */
export async function createUserNotice(input: UserNoticeInput, client: Pick<Prisma.TransactionClient, "userNotice"> = getDb()) {
  const { tenantId, userId, kind, dedupeKey } = input;
  const content = {
    title: input.title.slice(0, 200),
    body: input.body?.slice(0, 1200) ?? null,
    href: input.href?.startsWith("/t/") ? input.href : null,
  };
  if (!dedupeKey) {
    await client.userNotice.create({ data: { tenantId, userId, kind, ...content } });
    return;
  }
  // La clave es única por persona: la empresa forma parte de ella para que nunca se pise el aviso de otra.
  const key = `${tenantId}:${dedupeKey}`;
  await client.userNotice.upsert({
    where: { userId_dedupeKey: { userId, dedupeKey: key } },
    create: { tenantId, userId, kind, dedupeKey: key, ...content },
    update: { ...content, kind, readAt: null, createdAt: new Date() },
  });
}
