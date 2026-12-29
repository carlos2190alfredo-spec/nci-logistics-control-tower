import { describe, expect, it } from "vitest";
import { driverContainers } from "@/lib/domain/driver-cargo";

const request = { container: { number: "MSCU1", sealNumber: "S-1", bookingReference: "BK-1" } };
const record = (values: Partial<{ containerNumber: string; sealNumber: string; booking: string }> = {}) => ({
  containerNumber: null,
  sealNumber: null,
  booking: null,
  ...values,
});

describe("driverContainers", () => {
  it("sin expediente usa lo escrito en la solicitud; sin nada, nada", () => {
    expect(driverContainers([], request)).toEqual([{ number: "MSCU1", seal: "S-1", booking: "BK-1" }]);
    expect(driverContainers([], null)).toEqual([]);
    expect(driverContainers([], { container: { size: "40" } })).toEqual([]);
  });

  it("manda el expediente y rellena lo que le falte", () => {
    expect(driverContainers([record({ containerNumber: "mscu1", sealNumber: "S-2" })], request)).toEqual([
      { number: "mscu1", seal: "S-2", booking: "BK-1" },
    ]);
  });

  it("no mezcla datos de otro contenedor", () => {
    expect(driverContainers([record({ containerNumber: "OTRO9" })], request)).toEqual([{ number: "OTRO9", seal: null, booking: null }]);
    expect(driverContainers([record({ containerNumber: "A" }), record({ containerNumber: "B" })], request)).toEqual([
      { number: "A", seal: null, booking: null },
      { number: "B", seal: null, booking: null },
    ]);
  });
});
