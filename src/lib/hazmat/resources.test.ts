import { describe, expect, it } from "vitest";
import { hazmatCrewMismatches, type AssignedCrew } from "./resources";

const assigned: AssignedCrew = { driver: { code: "DR-1" }, vehicle: { code: "VH-1", plate: "AB-123" }, equipment: { code: "CI-1" } };

describe("recursos de una orden frente a los del viaje", () => {
  it("coinciden sin distinguir mayúsculas ni espacios; el cabezal puede ir por placa", () => {
    expect(hazmatCrewMismatches({ driverCode: " dr-1 ", vehicleCode: "ab-123", tankCode: "ci-1" }, assigned)).toEqual([]);
  });

  it("lo que la orden no indica no se compara", () => {
    expect(hazmatCrewMismatches({ driverCode: null, vehicleCode: "", tankCode: undefined }, assigned)).toEqual([]);
  });

  it("dice cuál difiere y qué hay asignado", () => {
    expect(hazmatCrewMismatches({ driverCode: "DR-2", vehicleCode: "VH-1", tankCode: "CI-9" }, { ...assigned, equipment: null })).toEqual([
      "conductor DR-2 (asignado: DR-1)",
      "cisterna CI-9 (asignado: ninguno)",
    ]);
  });
});
