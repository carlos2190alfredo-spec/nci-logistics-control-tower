import { describe, expect, it } from "vitest";
import { findMissingDocuments, lightWithMissing, ruleApplies, type DocumentRule, type RuleDocument, type RuleUnit } from "./rules";

const now = new Date("2026-12-27T15:00:00Z");
const rule = (over: Partial<DocumentRule> = {}): DocumentRule => ({
  id: "r1", name: "Licencia del conductor", entityType: "CONDUCTOR", documentType: "Licencia",
  severity: "ALTA", blocks: false, active: true, effectiveFrom: null, ...over,
});
const doc = (over: Partial<RuleDocument> = {}): RuleDocument => ({
  entityType: "CONDUCTOR", entityId: "DR-1", documentType: "Licencia", status: "VIGENTE", expiresAt: null, alertDaysBefore: [30], ...over,
});
const driver: RuleUnit = { entityType: "CONDUCTOR", code: "DR-1" };
const reasons = (documents: RuleDocument[], rules = [rule()], units = [driver]) =>
  findMissingDocuments(rules, units, documents, now).map((missing) => missing.reason);

describe("reglas de documentos", () => {
  it("un documento verificado y sin vencer cumple, sin distinguir mayúsculas ni espacios", () => {
    expect(reasons([doc({ entityId: " dr-1 ", documentType: "LICENCIA" })])).toEqual([]);
    expect(reasons([doc({ expiresAt: new Date("2027-01-05T00:00:00Z") })])).toEqual([]);
  });

  it("dice por qué falta", () => {
    expect(reasons([])).toEqual(["SIN_REGISTRO"]);
    expect(reasons([doc({ status: "PENDIENTE" })])).toEqual(["SIN_VERIFICAR"]);
    expect(reasons([doc({ expiresAt: new Date("2026-12-26T00:00:00Z") })])).toEqual(["NO_VIGENTE"]);
    expect(reasons([doc({ status: "RECHAZADO" })])).toEqual(["NO_VIGENTE"]);
    expect(reasons([doc({ documentType: "Seguro" })])).toEqual(["SIN_REGISTRO"]);
  });

  it("el vehículo vale con su código o con su placa", () => {
    const rules = [rule({ entityType: "VEHICULO", documentType: "Seguro" })];
    const units: RuleUnit[] = [{ entityType: "VEHICULO", code: "VH-1", plate: "AB-12" }, driver];
    expect(reasons([doc({ entityType: "VEHICULO", entityId: "ab-12", documentType: "Seguro" })], rules, units)).toEqual([]);
    expect(reasons([], rules, units)).toEqual(["SIN_REGISTRO"]);
  });

  it("no aplica una regla inactiva, incompleta o que todavía no rige", () => {
    expect(ruleApplies(rule({ active: false }), now)).toBe(false);
    expect(ruleApplies(rule({ documentType: null }), now)).toBe(false);
    expect(ruleApplies(rule({ entityType: "TERMINAL" }), now)).toBe(false);
    expect(ruleApplies(rule({ effectiveFrom: new Date("2026-12-28T00:00:00Z") }), now)).toBe(false);
    expect(ruleApplies(rule({ effectiveFrom: new Date("2026-12-27T00:00:00Z") }), now)).toBe(true);
  });

  it("el semáforo no dice «habilitado» si falta algo", () => {
    const missing = findMissingDocuments([rule()], [driver], [], now);
    expect(lightWithMissing("VERDE", missing)).toBe("AMARILLO");
    expect(lightWithMissing("GRIS", missing)).toBe("GRIS");
    expect(lightWithMissing("VERDE", findMissingDocuments([rule({ blocks: true })], [driver], [], now))).toBe("ROJO");
    expect(lightWithMissing("VERDE", [])).toBe("VERDE");
  });
});
