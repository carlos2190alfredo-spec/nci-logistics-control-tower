import { describe, expect, it } from "vitest";
import { tripComplianceLight } from "./compliance";

describe("tripComplianceLight", () => {
  it("con el módulo apagado calla «información incompleta», pero no lo que bloquea o vence", () => {
    expect(tripComplianceLight("GRIS", false)).toBeNull();
    expect(tripComplianceLight("ROJO", false)).toBe("ROJO");
    expect(tripComplianceLight("AMARILLO", false)).toBe("AMARILLO");
  });

  it("con el módulo encendido muestra todo lo que no está en regla", () => {
    expect(tripComplianceLight("GRIS", true)).toBe("GRIS");
    expect(tripComplianceLight("ROJO", true)).toBe("ROJO");
  });

  it("no muestra nada en verde o sin dato", () => {
    expect(tripComplianceLight("VERDE", true)).toBeNull();
    expect(tripComplianceLight(undefined, true)).toBeNull();
  });
});
