import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SEG-02 (ADR-061): un módulo "use server" publica CADA export como endpoint que cualquiera puede llamar con
 * argumentos propios. Por eso (1) solo los archivos `*actions.ts` pueden llevar la directiva y (2) ninguna acción
 * exportada recibe `userId`/`actorId` como argumento: la identidad sale siempre de la sesión.
 */
const SRC = path.resolve(__dirname, "../..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "generated" || name === "node_modules") return [];
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const USE_SERVER = /^\s*["']use server["']/m;
const files = walk(SRC).filter(
  (f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f),
);
const useServerFiles = files.filter((f) =>
  USE_SERVER.test(readFileSync(f, "utf8").slice(0, 400)),
);

/** Acciones que reciben el id de una EMPRESA ya ligado en la página y comprueban rol de plataforma dentro. */
const ALLOWED_TENANT_ID_PARAM = new Set([
  "tenant-actions.ts:updateTenantAction",
]);

describe("superficie de los módulos use server", () => {
  it("hay módulos con la directiva (la prueba no está vacía)", () => {
    expect(useServerFiles.length).toBeGreaterThan(20);
  });

  it("solo los archivos *actions.ts llevan la directiva", () => {
    const offenders = useServerFiles
      .map((f) => path.relative(SRC, f))
      .filter((f) => !/(^|\/)[\w-]*actions\.ts$/.test(f));
    expect(offenders).toEqual([]);
  });

  it("ninguna acción exportada recibe userId ni actorId como argumento", () => {
    const offenders: string[] = [];
    for (const file of useServerFiles) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(
        /^export\s+async\s+function\s+(\w+)\s*\(([^)]*)\)/gm,
      )) {
        if (/\b(userId|actorId)\b/.test(match[2] ?? ""))
          offenders.push(`${path.basename(file)}:${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("las acciones con tenantId como argumento están en la lista revisada", () => {
    const found: string[] = [];
    for (const file of useServerFiles) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(
        /^export\s+async\s+function\s+(\w+)\s*\(([^)]*)\)/gm,
      )) {
        if (/\btenantId\b/.test(match[2] ?? ""))
          found.push(`${path.basename(file)}:${match[1]}`);
      }
    }
    expect(found.filter((f) => !ALLOWED_TENANT_ID_PARAM.has(f))).toEqual([]);
  });
});
