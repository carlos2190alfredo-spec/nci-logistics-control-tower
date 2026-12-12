import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { enforceRateLimit, isRateLimited } from "@/lib/server/rate-limit";
import { connectTestDb } from "./helpers/db";

/** SEG-04 (ADR-061): el tope de fallos por cuenta cuenta solo los fallos y `isRateLimited` solo lee. */
const db = connectTestDb();
const SCOPE = "auth.login.fail";
const keys: string[] = [];
const freshKey = () => {
  const key = `zz-db-${randomUUID()}@nci.test`;
  keys.push(key);
  return key;
};

afterAll(async () => {
  await db.rateLimitBucket.deleteMany({
    where: { scope: SCOPE, key: { in: keys } },
  });
  await db.$disconnect();
});

describe("tope de fallos de login", () => {
  it("no bloquea hasta agotar el cupo y bloquea después", async () => {
    const key = freshKey();
    expect(await isRateLimited({ scope: SCOPE, key, limit: 3 })).toBe(false);

    for (let i = 0; i < 2; i += 1)
      await enforceRateLimit({
        scope: SCOPE,
        key,
        limit: 3,
        windowSeconds: 900,
      });
    expect(await isRateLimited({ scope: SCOPE, key, limit: 3 })).toBe(false);

    await enforceRateLimit({ scope: SCOPE, key, limit: 3, windowSeconds: 900 });
    expect(await isRateLimited({ scope: SCOPE, key, limit: 3 })).toBe(true);
  });

  it("consultar no suma: mil consultas no bloquean a nadie", async () => {
    const key = freshKey();
    for (let i = 0; i < 20; i += 1)
      await isRateLimited({ scope: SCOPE, key, limit: 3 });
    expect(await isRateLimited({ scope: SCOPE, key, limit: 3 })).toBe(false);
  });

  it("una ventana vencida deja de bloquear", async () => {
    const key = freshKey();
    for (let i = 0; i < 3; i += 1)
      await enforceRateLimit({
        scope: SCOPE,
        key,
        limit: 3,
        windowSeconds: 900,
      });
    await db.rateLimitBucket.updateMany({
      where: { scope: SCOPE, key },
      data: { windowEnd: new Date(Date.now() - 1000) },
    });
    expect(await isRateLimited({ scope: SCOPE, key, limit: 3 })).toBe(false);
  });

  it("una cuenta bloqueada no bloquea a otra", async () => {
    const blocked = freshKey();
    const other = freshKey();
    for (let i = 0; i < 3; i += 1)
      await enforceRateLimit({
        scope: SCOPE,
        key: blocked,
        limit: 3,
        windowSeconds: 900,
      });
    expect(await isRateLimited({ scope: SCOPE, key: blocked, limit: 3 })).toBe(
      true,
    );
    expect(await isRateLimited({ scope: SCOPE, key: other, limit: 3 })).toBe(
      false,
    );
  });
});
