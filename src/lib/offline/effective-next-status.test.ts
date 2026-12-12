import { describe, expect, it } from "vitest";
import { effectiveNextStatus } from "./effective-next-status";

describe("effectiveNextStatus (COD-01)", () => {
  it("conserva la elección si sigue siendo una opción", () => {
    expect(
      effectiveNextStatus("ARRIVED_AT_ORIGIN", [
        "EN_ROUTE_TO_ORIGIN",
        "ARRIVED_AT_ORIGIN",
      ]),
    ).toBe("ARRIVED_AT_ORIGIN");
  });
  it("tras avanzar el viaje, no reenvía el estado anterior: toma la primera opción vigente", () => {
    expect(
      effectiveNextStatus("DRIVER_CONFIRMED", ["EN_ROUTE_TO_ORIGIN"]),
    ).toBe("EN_ROUTE_TO_ORIGIN");
  });
  it("sin elección usa la primera opción", () => {
    expect(effectiveNextStatus("", ["DRIVER_CONFIRMED"])).toBe(
      "DRIVER_CONFIRMED",
    );
  });
  it("sin opciones devuelve vacío", () => {
    expect(effectiveNextStatus("DRIVER_CONFIRMED", [])).toBe("");
  });
});
