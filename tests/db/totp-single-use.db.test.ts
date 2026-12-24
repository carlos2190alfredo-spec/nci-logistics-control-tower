import { createHash, randomBytes } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { currentSession } from "./helpers/session";
import { createTestUser, destroyTestUsers } from "./helpers/tenants";

/** Un código TOTP aceptado no vuelve a servir para la misma cuenta (ADR-076), contra PostgreSQL real. */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

import { hashPassword } from "@/lib/server/crypto";
import { verifyAndActivateMfa, verifyMfaCode, verifyRecoveryCode } from "@/lib/server/mfa";
import { deactivateMfaAction, regenerateCodesAction, verifyMfaLoginAction } from "@/lib/server/mfa-actions";
import { encryptSecret, generateTotpSecret, hashRecoveryCode } from "@/lib/server/mfa-crypto";
import { beginPasskeyRegistrationAction } from "@/lib/server/passkey-actions";

const db = connectTestDb();
const userIds: string[] = [];
const password = randomBytes(18).toString("base64url");
const totpKey = generateTotpSecret();

/** Mitad de un periodo de 30 s: ni el reloj real ni la carga de la máquina mueven el paso durante la prueba. */
const NOW = Math.floor(Date.now() / 30_000) * 30_000 + 15_000;
const codeAt = (stepOffset = 0) =>
  new TOTP({ secret: totpKey, algorithm: "SHA1", digits: 6, period: 30 }).generate({ timestamp: NOW + stepOffset * 30_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  currentSession.token = "";
});
afterAll(async () => {
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

async function account(label: string, { verified = true } = {}) {
  const user = await createTestUser(db, label);
  userIds.push(user.id);
  await db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
  const { encrypted, iv, authTag } = encryptSecret(totpKey);
  await db.userMfaSecret.create({
    data: { userId: user.id, encryptedSecret: encrypted, iv, authTag, verified, verifiedAt: verified ? new Date(NOW) : null },
  });
  return user.id;
}

/** Deja la cookie apuntando a una sesión nueva de la cuenta. */
async function signedIn(userId: string, authLevel: "PARTIAL_MFA_PENDING" | "MFA_VERIFIED") {
  const token = randomBytes(24).toString("base64url");
  const session = await db.session.create({
    data: { userId, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(NOW + 3_600_000), authLevel },
  });
  currentSession.token = token;
  return session.id;
}

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const failure = (promise: Promise<unknown>) => promise.then(() => "sin error", (error: Error) => error.message);
const level = async (id: string) => (await db.session.findUniqueOrThrow({ where: { id } })).authLevel;

describe("un código TOTP sirve una sola vez", () => {
  it("la segunda vez se rechaza", async () => {
    const userId = await account("totp-repetido");
    expect((await verifyMfaCode(userId, codeAt())).valid).toBe(true);
    expect((await verifyMfaCode(userId, codeAt())).valid).toBe(false);
  });

  it("con peticiones simultáneas entra una sola", async () => {
    // Varias cuentas: una carrera ganada por casualidad no hace pasar la prueba.
    for (let round = 0; round < 5; round += 1) {
      const userId = await account("totp-carrera");
      const results = await Promise.all(Array.from({ length: 8 }, () => verifyMfaCode(userId, codeAt())));
      expect(results.filter((result) => result.valid)).toHaveLength(1);
    }
  });

  it("tampoco vuelve atrás: tras aceptar un código no entra uno anterior; el siguiente sí", async () => {
    const userId = await account("totp-anterior");
    expect((await verifyMfaCode(userId, codeAt(0))).valid).toBe(true);
    expect((await verifyMfaCode(userId, codeAt(-1))).valid).toBe(false);
    expect((await verifyMfaCode(userId, codeAt(1))).valid).toBe(true);
    expect((await verifyMfaCode(userId, codeAt(0))).valid).toBe(false);
  });

  it("es por cuenta: otra con el mismo secreto usa el mismo código", async () => {
    const first = await account("totp-cuenta-a");
    const second = await account("totp-cuenta-b");
    expect((await verifyMfaCode(first, codeAt())).valid).toBe(true);
    expect((await verifyMfaCode(second, codeAt())).valid).toBe(true);
  });

  it("un código equivocado no gasta nada", async () => {
    const userId = await account("totp-equivocado");
    const wrong = codeAt() === "000000" ? "000001" : "000000";
    expect((await verifyMfaCode(userId, wrong)).valid).toBe(false);
    expect((await verifyMfaCode(userId, codeAt())).valid).toBe(true);
  });

  it("los códigos de recuperación siguen igual, también después de usar un TOTP", async () => {
    const userId = await account("totp-recuperacion");
    const recovery = "aaaaa-bbbbb-ccccc-ddddd";
    await db.mfaRecoveryCode.create({ data: { userId, codeHash: hashRecoveryCode(recovery) } });
    expect((await verifyMfaCode(userId, codeAt())).valid).toBe(true);
    expect((await verifyRecoveryCode(userId, recovery)).valid).toBe(true);
    expect((await verifyRecoveryCode(userId, recovery)).valid).toBe(false);
  });
});

describe("activación", () => {
  it("el código con el que se activa no sirve después", async () => {
    const userId = await account("totp-activa", { verified: false });
    expect(await verifyAndActivateMfa(userId, codeAt())).toHaveProperty("recoveryCodes");
    expect((await verifyMfaCode(userId, codeAt())).valid).toBe(false);
    expect((await verifyMfaCode(userId, codeAt(1))).valid).toBe(true);
  });

  it("activaciones simultáneas: una sola, con un solo juego de códigos de recuperación", async () => {
    const userId = await account("totp-activa-doble", { verified: false });
    const results = await Promise.all(Array.from({ length: 4 }, () => verifyAndActivateMfa(userId, codeAt())));
    expect(results.filter((result) => "recoveryCodes" in result)).toHaveLength(1);
    expect(await db.mfaRecoveryCode.count({ where: { userId } })).toBe(10);
  });
});

describe("acciones que piden el segundo factor", () => {
  it("acceso: el código que abrió una sesión no abre otra", async () => {
    const userId = await account("totp-acceso");
    const first = await signedIn(userId, "PARTIAL_MFA_PENDING");
    expect(await failure(verifyMfaLoginAction(null, form({ code: codeAt() })))).toContain("REDIRECT:");
    expect(await level(first)).toBe("MFA_VERIFIED");

    const second = await signedIn(userId, "PARTIAL_MFA_PENDING");
    expect(await verifyMfaLoginAction(null, form({ code: codeAt() }))).toMatchObject({ error: expect.stringContaining("ya usado") });
    expect(await level(second)).toBe("PARTIAL_MFA_PENDING");
  });

  it("regenerar códigos, desactivar y agregar una llave no aceptan el código ya usado", async () => {
    const userId = await account("totp-confirmaciones");
    await signedIn(userId, "MFA_VERIFIED");
    const data = (code = codeAt()) => form({ password, code, name: "Llave" });

    expect(await regenerateCodesAction(null, data())).toHaveProperty("recoveryCodes");
    expect(await regenerateCodesAction(null, data())).toHaveProperty("error");
    expect(await deactivateMfaAction(null, data())).toHaveProperty("error");
    expect(await beginPasskeyRegistrationAction(data())).toMatchObject({ ok: false, message: expect.stringContaining("ya usó") });
    expect(await db.userMfaSecret.count({ where: { userId } })).toBe(1);

    // Con una contraseña equivocada no se gasta el código siguiente.
    expect(await deactivateMfaAction(null, form({ password: "otra", code: codeAt(1) }))).toHaveProperty("error");
    expect(await deactivateMfaAction(null, data(codeAt(1)))).toEqual({ ok: true });
  });
});
