import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetUnclaimedAccount } from "@/lib/server/account-claim";
import { deactivateMfa, setupMfaSecret, verifyAndActivateMfa } from "@/lib/server/mfa";
import { encryptSecret } from "@/lib/server/mfa-crypto";
import { TOTP } from "otpauth";
import {
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  listPasskeys,
  removePasskey,
  startPasskeyAuthentication,
  startPasskeyRegistration,
} from "@/lib/server/passkeys";
import { connectTestDb } from "./helpers/db";
import { createTestUser, destroyTestUsers } from "./helpers/tenants";
import { softAuthenticator } from "./helpers/webauthn";

/** Llaves de acceso como segundo factor (ADR-074) contra PostgreSQL real y con firmas de verdad. */
const db = connectTestDb();
const RP = { rpID: "localhost", origin: "http://localhost:3000" };
const previousUrl = process.env.NEXT_PUBLIC_APP_URL;
const previousEnv = process.env.APP_ENV;
const userIds: string[] = [];

type Account = { userId: string; sessionId: string };

async function account(label: string, { totp = true } = {}): Promise<Account> {
  const user = await createTestUser(db, label);
  userIds.push(user.id);
  if (totp) {
    const secret = encryptSecret("JBSWY3DPEHPK3PXP4567ABCDEFGHIJKL");
    await db.userMfaSecret.create({
      data: { userId: user.id, encryptedSecret: secret.encrypted, iv: secret.iv, authTag: secret.authTag, verified: true, verifiedAt: new Date() },
    });
  }
  return { userId: user.id, sessionId: await session(user.id) };
}

async function session(userId: string) {
  const row = await db.session.create({
    data: { userId, tokenHash: `zz-pk-${Math.random()}`, expiresAt: new Date(Date.now() + 600_000), authLevel: "MFA_VERIFIED" },
  });
  return row.id;
}

async function register(who: Account, authenticator = softAuthenticator(RP), name = "Llave") {
  const started = await startPasskeyRegistration({ ...who, userName: "persona@example.test" });
  if (!started.ok) throw new Error(started.error);
  const result = await finishPasskeyRegistration({ ...who, name, response: authenticator.register(started.options.challenge) });
  return { authenticator, result, challenge: started.options.challenge };
}

async function challengeFor(who: Account) {
  const options = await startPasskeyAuthentication(who);
  if (!options) throw new Error("sin llaves");
  return options.challenge;
}

beforeAll(() => {
  process.env.APP_ENV = "local";
  process.env.NEXT_PUBLIC_APP_URL = RP.origin;
});

beforeEach(async () => {
  await db.webauthnCredential.deleteMany({ where: { userId: { in: userIds } } });
});

afterAll(async () => {
  if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = previousUrl;
  if (previousEnv === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = previousEnv;
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("alta", () => {
  it("guarda la llave con su clave pública y queda auditada", async () => {
    const who = await account("pk-alta");
    const { result, authenticator } = await register(who, undefined, "Huella del teléfono");

    expect(result).toMatchObject({ ok: true });
    expect(await listPasskeys(who.userId)).toMatchObject([{ name: "Huella del teléfono", lastUsedAt: null }]);
    const row = await db.webauthnCredential.findFirstOrThrow({ where: { userId: who.userId } });
    expect(row.credentialId).toBe(authenticator.credentialId);
    expect(await db.auditLog.count({ where: { actorId: who.userId, action: "mfa.passkey_registered" } })).toBe(1);
  });

  it("sin el segundo factor TOTP activo no se puede", async () => {
    const who = await account("pk-sin-totp", { totp: false });
    expect(await startPasskeyRegistration({ ...who, userName: "x@example.test" })).toEqual({ ok: false, error: "MFA_NOT_ACTIVE" });
  });

  it("el desafío sirve una sola vez, solo en su sesión y antes de vencer", async () => {
    const who = await account("pk-desafio");
    const { challenge } = await register(who);
    expect(await finishPasskeyRegistration({ ...who, name: "Otra", response: softAuthenticator(RP).register(challenge) })).toEqual({ ok: false, error: "CHALLENGE" });

    const started = await startPasskeyRegistration({ ...who, userName: "x@example.test" });
    if (!started.ok) throw new Error(started.error);
    const response = softAuthenticator(RP).register(started.options.challenge);
    const elsewhere = { userId: who.userId, sessionId: await session(who.userId) };
    expect(await finishPasskeyRegistration({ ...elsewhere, name: "Ajena", response })).toEqual({ ok: false, error: "CHALLENGE" });

    await db.webauthnChallenge.updateMany({ where: { userId: who.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await finishPasskeyRegistration({ ...who, name: "Tarde", response })).toEqual({ ok: false, error: "CHALLENGE" });
    expect(await listPasskeys(who.userId)).toHaveLength(1);
  });

  it("rechaza otro origen u otro dominio", async () => {
    const who = await account("pk-origen");
    for (const override of [{ origin: "https://atacante.example" }, { rpID: "atacante.example" }]) {
      const started = await startPasskeyRegistration({ ...who, userName: "x@example.test" });
      if (!started.ok) throw new Error(started.error);
      const response = softAuthenticator(RP).register(started.options.challenge, override);
      expect(await finishPasskeyRegistration({ ...who, name: "Falsa", response })).toEqual({ ok: false, error: "INVALID" });
    }
    expect(await listPasskeys(who.userId)).toHaveLength(0);
  });
});

describe("entrada con la llave", () => {
  it("una firma válida entra una vez: repetirla o reutilizar el desafío no", async () => {
    const who = await account("pk-login");
    const { authenticator } = await register(who);
    const challenge = await challengeFor(who);
    const response = authenticator.assert(challenge, 1);

    expect(await finishPasskeyAuthentication({ ...who, response })).toMatchObject({ ok: true });
    expect(await finishPasskeyAuthentication({ ...who, response })).toEqual({ ok: false, error: "CHALLENGE" });

    // La misma respuesta contra un desafío nuevo tampoco: firmó el anterior.
    await challengeFor(who);
    expect(await finishPasskeyAuthentication({ ...who, response })).toEqual({ ok: false, error: "INVALID" });
    expect((await listPasskeys(who.userId))[0].lastUsedAt).not.toBeNull();
  });

  it("un contador que retrocede delata una copia de la llave", async () => {
    const who = await account("pk-contador");
    const { authenticator } = await register(who);
    expect(await finishPasskeyAuthentication({ ...who, response: authenticator.assert(await challengeFor(who), 7) })).toMatchObject({ ok: true });
    expect(await finishPasskeyAuthentication({ ...who, response: authenticator.assert(await challengeFor(who), 7) })).toEqual({ ok: false, error: "INVALID" });
    expect(await finishPasskeyAuthentication({ ...who, response: authenticator.assert(await challengeFor(who), 8) })).toMatchObject({ ok: true });
  });

  it("la llave de una cuenta no sirve para otra", async () => {
    const owner = await account("pk-duena");
    const intruder = await account("pk-intrusa");
    const { authenticator } = await register(owner);
    await register(intruder);

    const response = authenticator.assert(await challengeFor(intruder), 1);
    expect(await finishPasskeyAuthentication({ ...intruder, response })).toEqual({ ok: false, error: "UNKNOWN" });
  });

  it("dos envíos simultáneos de la misma firma solo entran una vez", async () => {
    const who = await account("pk-doble");
    const { authenticator } = await register(who);
    const response = authenticator.assert(await challengeFor(who), 1);

    const results = await Promise.all([1, 2, 3].map(() => finishPasskeyAuthentication({ ...who, response })));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });
});

describe("baja", () => {
  it("cada quien quita solo las suyas", async () => {
    const who = await account("pk-baja");
    const other = await account("pk-otra");
    await register(who);
    const [passkey] = await listPasskeys(who.userId);

    expect(await removePasskey(other.userId, passkey.id)).toBeNull();
    expect(await removePasskey(who.userId, passkey.id)).toEqual({ name: "Llave" });
    expect(await listPasskeys(who.userId)).toHaveLength(0);
  });

  it("activar el TOTP de nuevo no revive una llave que se hubiera colado mientras estaba apagado", async () => {
    const who = await account("pk-revive", { totp: false });
    // Un alta que iba en vuelo cuando se desactivó el TOTP deja la fila después del borrado.
    await db.webauthnCredential.create({ data: { userId: who.userId, credentialId: `zz-${who.userId}`, publicKey: new Uint8Array([1]), name: "Vieja" } });

    const setup = await setupMfaSecret(who.userId, "x@example.test");
    if ("error" in setup) throw new Error(setup.error);
    const code = new TOTP({ secret: setup.secret, algorithm: "SHA1", digits: 6, period: 30 }).generate();
    expect(await verifyAndActivateMfa(who.userId, code)).toHaveProperty("recoveryCodes");
    expect(await listPasskeys(who.userId)).toHaveLength(0);
  });

  it("desactivar el TOTP o reclamar la cuenta quita todas las llaves", async () => {
    const who = await account("pk-off");
    await register(who);
    await deactivateMfa(who.userId);
    expect(await listPasskeys(who.userId)).toHaveLength(0);

    const claimed = await account("pk-reclamada");
    await register(claimed);
    await db.$transaction((tx) => resetUnclaimedAccount(tx, claimed.userId, "!"));
    expect(await listPasskeys(claimed.userId)).toHaveLength(0);
  });
});
