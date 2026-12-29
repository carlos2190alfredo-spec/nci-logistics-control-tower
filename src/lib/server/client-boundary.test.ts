import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Llamar en el servidor a una función de un módulo «use client» rompe la pantalla en el navegador, y ni
// TypeScript ni las pruebas de unidad lo ven. Desde el servidor solo se importan de ahí componentes y tipos.
const SRC = path.resolve("src");
const isFile = (file: string) => existsSync(file) && statSync(file).isFile();
const isClient = (code: string) => /^\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use client["']/.test(code);

function resolveImport(from: string, specifier: string) {
  const base = specifier.startsWith("@/")
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? path.resolve(path.dirname(from), specifier)
      : null;
  if (!base || base.includes(`${path.sep}generated`)) return null;
  return [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find(isFile) ?? null;
}

describe("frontera entre servidor y cliente", () => {
  it("el código de servidor no importa funciones ni constantes de módulos «use client»", () => {
    const queue = readdirSync(path.join(SRC, "app"), { recursive: true, encoding: "utf8" })
      .filter((file) => /(^|[\\/])(page|layout|route|loading|not-found|template|default)\.tsx?$/.test(file))
      .map((file) => path.join(SRC, "app", file));
    const seen = new Set<string>();
    const wrong: string[] = [];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const code = readFileSync(file, "utf8");
      if (isClient(code)) continue;
      for (const [, typeOnly, clause, specifier] of code.matchAll(/import\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g)) {
        const target = resolveImport(file, specifier);
        if (!target || typeOnly) continue;
        if (!isClient(readFileSync(target, "utf8"))) {
          queue.push(target);
          continue;
        }
        for (const raw of /\{([\s\S]*)\}/.exec(clause)?.[1].split(",") ?? []) {
          const name = raw.trim();
          // Un componente va en PascalCase; lo demás (camelCase o CONSTANTE) es un valor.
          if (name && !name.startsWith("type ") && !/^[A-Z][a-z]/.test(name)) {
            wrong.push(`${path.relative(SRC, file)} importa ${name} de ${specifier}`);
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  });
});
