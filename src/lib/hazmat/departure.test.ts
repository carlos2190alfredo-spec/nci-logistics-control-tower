import { describe, expect, it } from "vitest";
import { isDepartureTransition } from "@/lib/hazmat/departure";

describe("isDepartureTransition", () => {
  it("son salida: hacia el origen y, ya cargada, hacia el destino", () => {
    expect(isDepartureTransition("DRIVER_CONFIRMED", "EN_ROUTE_TO_ORIGIN")).toBe(true);
    expect(isDepartureTransition("LOADING_OR_PICKUP", "IN_TRANSIT")).toBe(true);
  });

  it("no son salida los demás pasos ni el reintento de una entrega fallida", () => {
    expect(isDepartureTransition("ASSIGNED", "DRIVER_CONFIRMED")).toBe(false);
    expect(isDepartureTransition("ARRIVED_AT_ORIGIN", "LOADING_OR_PICKUP")).toBe(false);
    expect(isDepartureTransition("DELIVERY_FAILED", "IN_TRANSIT")).toBe(false);
    expect(isDepartureTransition("DRIVER_CONFIRMED", "CANCELLED")).toBe(false);
  });
});
