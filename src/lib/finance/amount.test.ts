import { describe, expect, it } from "vitest";
import { parseAmount } from "./amount";

describe("parseAmount (FIN-01)", () => {
  it("acepta centavos y cero sin alterar el texto", () => {
    expect(["45.75", "0.99", "10.5", "1250", " 0 "].map(parseAmount)).toEqual([
      "45.75",
      "0.99",
      "10.5",
      "1250",
      "0",
    ]);
  });

  it("rechaza en lugar de redondear, y todo lo que no sea un monto", () => {
    for (const bad of [
      "45.755",
      "-1",
      "1e3",
      "1,250.00",
      "",
      "abc",
      "1000000000000",
    ])
      expect(parseAmount(bad), bad).toBeNull();
    expect(parseAmount(undefined)).toBeNull();
  });
});
