import { describe, expect, it } from "vitest";
import { equipmentInputSchema, equipmentUpdateSchema, safeParseInput, vehicleInputSchema } from "@/lib/catalog/schemas";
import { fleetWarnings, knownCargoKg, parseKg, splitVehicleTypes } from "@/lib/fleet/load";

const container = (values: Partial<Record<"weightKg" | "tareKg" | "grossWeightKg" | "vgmKg", number>>) => ({
  weightKg: null, tareKg: null, grossWeightKg: null, vgmKg: null, ...values,
});
const tractor = { code: "PA-1", type: "Cabezal", capacityKg: null };
const chassis = { code: "CH-1", capacityKg: 28_000, compatibleVehicleTypes: ["Tracto camión", "Cabezal"] };

describe("capacidad y compatibilidad de la flota", () => {
  it("lee kg enteros y rechaza lo demás", () => {
    expect(parseKg(" 28000 ")).toBe(28_000);
    for (const bad of ["", "0", "-1", "28.000", "28,000", "1e4", "1234567", "mucho"]) expect(parseKg(bad), bad).toBeNull();
  });

  it("separa los tipos sin repetir ni distinguir mayúsculas o tildes", () => {
    expect(splitVehicleTypes(" Cabezal, camión  rígido;Camion Rigido,, cabezal ")).toEqual(["Cabezal", "camión rígido"]);
  });

  it("toma el mejor peso del contenedor y la mayor de las dos fuentes, sin convertir volúmenes", () => {
    expect(knownCargoKg([], [])).toBeNull();
    expect(knownCargoKg([container({ weightKg: 20_000, tareKg: 2_000 }), container({ grossWeightKg: 5_000, vgmKg: 6_000 })], [])).toBe(28_000);
    expect(knownCargoKg([container({ grossWeightKg: 10_000 })], [{ quantity: "12.5", unit: "t" }])).toBe(12_500);
    expect(knownCargoKg([], [{ quantity: "900", unit: "Kg." }, { quantity: "5000", unit: "galones" }])).toBe(900);
  });

  it("no avisa cuando faltan datos o la pareja es compatible y cabe", () => {
    expect(fleetWarnings({ vehicle: tractor, equipment: null, cargoKg: 50_000 })).toEqual([]);
    expect(fleetWarnings({ vehicle: tractor, equipment: { ...chassis, compatibleVehicleTypes: [] }, cargoKg: null })).toEqual([]);
    expect(fleetWarnings({ vehicle: { ...tractor, type: "CABEZAL" }, equipment: chassis, cargoKg: 28_000 })).toEqual([]);
  });

  it("avisa de pareja incompatible y de cada capacidad superada", () => {
    const warnings = fleetWarnings({ vehicle: { code: "PK-1", type: "Pickup", capacityKg: 1_000 }, equipment: chassis, cargoKg: 30_000 });
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain("no figura como compatible con vehículos de tipo «Pickup»");
    expect(warnings[1]).toContain("del equipo CH-1 (28,000 kg)");
    expect(warnings[2]).toContain("del vehículo PK-1 (1,000 kg)");
  });

  it("los formularios de flota aceptan capacidad y tipos, y sin ellos no añaden claves", () => {
    const vehicle = safeParseInput(vehicleInputSchema, { plate: "ABC123", capacityKg: "12000" });
    expect(vehicle.data).toMatchObject({ capacityKg: 12_000 });
    const equipment = safeParseInput(equipmentInputSchema, { code: "CH-1", compatibleVehicleTypes: "Cabezal, Pickup" });
    expect(equipment.data).toEqual({ code: "CH-1", type: "Equipo", compatibleVehicleTypes: ["Cabezal", "Pickup"] });
    expect(safeParseInput(equipmentUpdateSchema, { type: "Chasis", capacityKg: "12,5" }).success).toBe(false);
  });
});
