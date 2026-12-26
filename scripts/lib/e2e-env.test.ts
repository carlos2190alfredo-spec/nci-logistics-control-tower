import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadLocalEnvForE2E } from "./e2e-env";

let dir: string;
let file: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "e2e-env-"));
  file = path.join(dir, ".env.local");
  writeFileSync(file, 'DATABASE_URL="postgresql://archivo"\nAPP_ENV="local"\nMAIL_HOST="del-archivo"\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("entorno de las pruebas de navegador", () => {
  it("sin DATABASE_URL carga el archivo sin pisar lo ya definido", () => {
    const env = { MAIL_HOST: "exportada" } as unknown as NodeJS.ProcessEnv;
    loadLocalEnvForE2E(env, file);
    expect(env).toEqual({ DATABASE_URL: "postgresql://archivo", APP_ENV: "local", MAIL_HOST: "exportada" });
  });

  it("con DATABASE_URL exportada (CI) no lee el archivo", () => {
    const env = { DATABASE_URL: "postgresql://ci" } as unknown as NodeJS.ProcessEnv;
    loadLocalEnvForE2E(env, file);
    expect(env).toEqual({ DATABASE_URL: "postgresql://ci" });
  });

  it("sin archivo no falla", () => {
    const env = {} as unknown as NodeJS.ProcessEnv;
    loadLocalEnvForE2E(env, path.join(dir, "no-existe"));
    expect(env).toEqual({});
  });
});
