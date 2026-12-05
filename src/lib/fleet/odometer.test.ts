import { describe, expect, it } from "vitest";
import { MAX_ODOMETER_KM, parseKm } from "./odometer";

describe("parseKm (ADR-053)", () => {
  it("acepta enteros de 0 a 9 999 999, con espacios en los extremos", () => {
    expect(parseKm("0")).toBe(0);
    expect(parseKm("109500")).toBe(109_500);
    expect(parseKm(" 42 ")).toBe(42);
    expect(parseKm(String(MAX_ODOMETER_KM))).toBe(9_999_999);
  });

  it("rechaza vacío, decimales, negativos, notación científica, miles con separador y texto", () => {
    for (const bad of [undefined, null, "", "   ", "12.5", "12,5", "-1", "+5", "1e5", "1 000", "1.000", "abc", "０１２"]) {
      expect(parseKm(bad as string | null | undefined)).toBeNull();
    }
  });

  it("rechaza más de 7 dígitos aunque sea un número entero", () => {
    expect(parseKm("10000000")).toBeNull();
    expect(parseKm("99999999999")).toBeNull();
  });
});
