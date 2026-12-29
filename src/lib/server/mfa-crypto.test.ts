import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret, getEncryptionKey } from "@/lib/server/mfa-crypto";

/** SEG-10: la clave que CI llevó escrita es pública (historial del repo); fuera de `local` no sirve. */
const PUBLISHED_CI_KEY = "1beb5803a9c9dccf7325297d74553b38fa072d1474c33ccabc99cca4bce2d7c8";
const OWN_KEY = "0f".repeat(32);

afterEach(() => vi.unstubAllEnvs());

describe("clave de cifrado de MFA", () => {
  it.each(["staging", "production"])("rechaza en %s la clave publicada, sin importar mayúsculas", (appEnv) => {
    vi.stubEnv("APP_ENV", appEnv);
    for (const value of [PUBLISHED_CI_KEY, PUBLISHED_CI_KEY.toUpperCase()]) {
      vi.stubEnv("MFA_ENCRYPTION_KEY", value);
      expect(() => getEncryptionKey()).toThrow(/publicada/);
    }
  });

  it("la admite en local y admite fuera de local una clave propia", () => {
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("MFA_ENCRYPTION_KEY", PUBLISHED_CI_KEY);
    expect(getEncryptionKey()).toHaveLength(32);
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("MFA_ENCRYPTION_KEY", OWN_KEY);
    expect(getEncryptionKey()).toHaveLength(32);
  });

  it("rechaza un valor de 64 caracteres que no es hexadecimal", () => {
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("MFA_ENCRYPTION_KEY", "z".repeat(64));
    expect(() => getEncryptionKey()).toThrow();
  });
});

describe("descifrado", () => {
  it("rechaza una etiqueta recortada, aunque sus bytes coincidan", () => {
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("MFA_ENCRYPTION_KEY", randomBytes(32).toString("hex"));
    const { encrypted, iv, authTag } = encryptSecret("secreto de prueba");
    expect(decryptSecret(encrypted, iv, authTag)).toBe("secreto de prueba");
    for (const length of [4, 8, 15]) {
      const short = Buffer.from(authTag, "base64").subarray(0, length).toString("base64");
      expect(() => decryptSecret(encrypted, iv, short), String(length)).toThrow();
    }
  });
});
