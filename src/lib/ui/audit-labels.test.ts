import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  auditActionLabel,
  auditEntityLabel,
  UNKNOWN_ACTION_LABEL,
  UNKNOWN_ENTITY_LABEL,
} from "./audit-labels";

const SRC = resolve(__dirname, "../..");

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

// Solo los archivos que escriben en la auditoría.
const writers = sources(SRC)
  .map((path) => readFileSync(path, "utf8"))
  .filter((text) => /\b(audit|auditAccessCut|driverEntry)\(|auditLog\.(create|createMany)\b/.test(text));

const literals = (pattern: RegExp) => [...new Set(writers.flatMap((text) => [...text.matchAll(pattern)].map((match) => match[1]!)))].sort();

describe("nombres visibles de la auditoría", () => {
  it("cada acción que el código escribe tiene nombre en español", () => {
    const actions = literals(/\baction:\s*"([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)"/g);
    expect(actions.length).toBeGreaterThan(30);
    expect(actions.filter((action) => auditActionLabel(action) === UNKNOWN_ACTION_LABEL)).toEqual([]);
  });

  it("cada entidad que el código escribe tiene nombre en español", () => {
    const entities = literals(/\bentity:\s*"([A-Z][A-Za-z]+)"/g);
    expect(entities.length).toBeGreaterThan(10);
    expect(entities.filter((entity) => auditEntityLabel(entity) === UNKNOWN_ENTITY_LABEL)).toEqual([]);
  });

  it("un código desconocido no se muestra crudo", () => {
    expect(auditActionLabel("algo.nuevo")).toBe(UNKNOWN_ACTION_LABEL);
    expect(auditActionLabel("constructor")).toBe(UNKNOWN_ACTION_LABEL);
    expect(auditEntityLabel("AlgoNuevo")).toBe(UNKNOWN_ENTITY_LABEL);
    expect(auditEntityLabel(null)).toBe("—");
  });
});
