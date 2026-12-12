import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { resetUnclaimedAccount } from "@/lib/server/account-claim";
import { connectTestDb } from "./helpers/db";

/**
 * SEG-01 (ADR-061) contra PostgreSQL real: una cuenta sin reclamar queda en blanco antes de ser propietaria.
 * Usa correos `zz-db-seg01-*@nci.test`, que se borran al terminar.
 */
const db = connectTestDb();
const created: string[] = [];

afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: created } } });
  await db.$disconnect();
});

async function seedAttackerAccount() {
  const user = await db.user.create({
    data: {
      name: "Cuenta precreada",
      email: `zz-db-seg01-${randomUUID()}@nci.test`,
      passwordHash: "hash-que-eligio-la-empresa-A",
      emailVerified: false,
    },
  });
  created.push(user.id);
  await db.userMfaSecret.create({
    data: {
      userId: user.id,
      encryptedSecret: "x",
      iv: "x",
      authTag: "x",
      verified: true,
      verifiedAt: new Date(),
    },
  });
  await db.mfaRecoveryCode.create({
    data: { userId: user.id, codeHash: `h-${randomUUID()}` },
  });
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: `t-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  await db.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: `r-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return user;
}

describe("resetUnclaimedAccount", () => {
  it("anula contraseña, autenticador, códigos, sesiones y enlaces de restablecimiento", async () => {
    const user = await seedAttackerAccount();

    await db.$transaction((tx) =>
      resetUnclaimedAccount(tx, user.id, "hash-inutilizable"),
    );

    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.passwordHash).toBe("hash-inutilizable");
    expect(await db.userMfaSecret.count({ where: { userId: user.id } })).toBe(
      0,
    );
    expect(await db.mfaRecoveryCode.count({ where: { userId: user.id } })).toBe(
      0,
    );
    expect(
      await db.session.count({ where: { userId: user.id, revokedAt: null } }),
    ).toBe(0);
    expect(
      await db.passwordResetToken.count({
        where: { userId: user.id, revokedAt: null, usedAt: null },
      }),
    ).toBe(0);
  });

  it("no toca a otra cuenta", async () => {
    const victim = await seedAttackerAccount();
    const bystander = await seedAttackerAccount();

    await db.$transaction((tx) =>
      resetUnclaimedAccount(tx, victim.id, "hash-inutilizable"),
    );

    const untouched = await db.user.findUniqueOrThrow({
      where: { id: bystander.id },
    });
    expect(untouched.passwordHash).toBe("hash-que-eligio-la-empresa-A");
    expect(
      await db.userMfaSecret.count({ where: { userId: bystander.id } }),
    ).toBe(1);
    expect(
      await db.session.count({
        where: { userId: bystander.id, revokedAt: null },
      }),
    ).toBe(1);
  });
});
