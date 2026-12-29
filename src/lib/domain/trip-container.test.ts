import { describe, expect, it } from "vitest";
import { containerFromCargo } from "@/lib/domain/trip-container";

const cargo = (container: Record<string, unknown>) => ({ contact: {}, container });

describe("containerFromCargo", () => {
  it("copia lo escrito y reconoce tamaño, tipo y operación", () => {
    expect(
      containerFromCargo(
        cargo({ number: "MSCU1", size: "40HC", type: "Dry", sealNumber: "S-1", bookingReference: "BK-1", emptyReturnRequired: true }),
        "Importación de contenedor",
      ),
    ).toMatchObject({
      containerNumber: "MSCU1",
      size: "S40",
      type: "SECO",
      fill: "LLENO",
      operationType: "IMPORTACION",
      sealNumber: "S-1",
      booking: "BK-1",
      notes: expect.stringContaining("devolver el contenedor vacío"),
    });
    expect(containerFromCargo(cargo({ size: "20'", type: "Reefer", loadStatus: "EMPTY" }), "Tránsito")).toMatchObject({
      size: "S20",
      type: "REFRIGERADO",
      fill: "VACIO",
      operationType: "TRANSITO",
    });
  });

  it("no inventa: lo desconocido queda marcado para revisar", () => {
    expect(containerFromCargo(cargo({ size: "enorme", type: "Ventilado" }), "Transporte")).toMatchObject({
      size: "OTRO",
      type: "ESPECIAL",
      operationType: "MOVIMIENTO_NACIONAL",
      notes: expect.stringContaining("Revise el tipo de operación."),
    });
  });

  it("sin datos de contenedor no hay expediente", () => {
    expect(containerFromCargo(null, "Importación")).toBeNull();
    expect(containerFromCargo({ contact: { name: "Ana" } }, "Importación")).toBeNull();
    expect(containerFromCargo(cargo({ emptyReturnRequired: false }), "Importación")).toBeNull();
  });
});
