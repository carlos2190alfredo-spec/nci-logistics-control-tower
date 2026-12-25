import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "dotenv";
import { afterEach, describe, expect, it, vi } from "vitest";

/** `.env.example` copiado tal cual a `.env.local` tiene que dejar funcionando el entorno local. */
const example = parse(readFileSync(path.resolve(__dirname, "../../../.env.example")));

async function withExampleEnv(overrides: Record<string, string> = {}) {
  vi.resetModules();
  for (const [name, value] of Object.entries({ ...example, ...overrides })) vi.stubEnv(name, value);
}

afterEach(() => vi.unstubAllEnvs());

describe(".env.example en local", () => {
  it("no repite variables (la última pisaría a la primera sin avisar)", () => {
    const names = readFileSync(path.resolve(__dirname, "../../../.env.example"), "utf8")
      .split("\n")
      .flatMap((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1] ?? []);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it("acepta los envíos del conductor desde localhost y sigue rechazando otros orígenes", async () => {
    await withExampleEnv();
    const { verifyMutationOrigin } = await import("@/lib/server/http-security");
    const from = (origin: string, host: string) => verifyMutationOrigin(new Request("http://localhost:3000/api", { headers: { origin, host } }));
    expect(from("http://localhost:3000", "localhost:3000")).toEqual({ ok: true });
    expect(from("https://otro.example", "localhost:3000").ok).toBe(false);
  });

  it("el almacén firma con la región local", async () => {
    await withExampleEnv();
    const { getStorageClient } = await import("@/lib/server/storage");
    await expect(getStorageClient().config.region()).resolves.toBe("local");
  });

  it("la clave de MFA sirve en local y se rechaza fuera de local", async () => {
    await withExampleEnv();
    const local = await import("@/lib/server/mfa-crypto");
    expect(local.getEncryptionKey()).toHaveLength(32);
    for (const appEnv of ["staging", "production"]) {
      await withExampleEnv({ APP_ENV: appEnv });
      const outside = await import("@/lib/server/mfa-crypto");
      expect(() => outside.getEncryptionKey(), appEnv).toThrow(/publicada en el repositorio/);
    }
  });
});
