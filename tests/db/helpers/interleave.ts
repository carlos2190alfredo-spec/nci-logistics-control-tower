import type { Prisma } from "../../../src/generated/prisma";
import { deferred, sleep, type Db } from "./db";

/**
 * Ordena a mano una carrera: `other` escribe dentro de una transacción que queda abierta; `action` corre mientras
 * tanto (lee sin ver lo no confirmado y choca con sus bloqueos) y después `other` confirma.
 */
export async function interleave<T>(
  db: Db,
  other: (tx: Prisma.TransactionClient) => Promise<unknown>,
  action: () => Promise<T>,
): Promise<{ value?: T; error?: unknown }> {
  const ready = deferred();
  const release = deferred();
  const holder = db.$transaction(
    async (tx) => {
      await other(tx);
      ready.resolve();
      await release.promise;
    },
    { timeout: 30_000 },
  );
  await Promise.race([ready.promise, holder]);
  const running = action().then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await sleep(700);
  release.resolve();
  await holder;
  return running;
}
