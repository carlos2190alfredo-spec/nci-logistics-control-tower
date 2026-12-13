import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Un flujo que GitHub no puede leer no falla en el PR: simplemente no corre, y los checks parecen limpios.
 * Sin dependencia de un analizador de YAML, se vigila el error que ya pasó: un valor sin comillas con «: » dentro.
 */
const DIR = join(__dirname, "../../.github/workflows");
const PLAIN_VALUE = /^\s*(?:- )?[A-Za-z0-9_-]+:\s+([^\s'"|>[{#&*].*)$/;

describe("flujos de GitHub Actions", () => {
  it.each(readdirSync(DIR).filter((file) => /\.ya?ml$/.test(file)))("%s no tiene valores sin comillas con «: »", (file) => {
    const broken = readFileSync(join(DIR, file), "utf8")
      .split("\n")
      .map((line, index) => ({ line: index + 1, value: PLAIN_VALUE.exec(line)?.[1].split(" #")[0] }))
      .filter(({ value }) => value?.includes(": "))
      .map(({ line, value }) => `${line}: ${value}`);
    expect(broken).toEqual([]);
  });
});
