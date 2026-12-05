import { describe, expect, it } from "vitest";
import { isOrphanAssetCode, normalizeFleetCode, resolveFleetAssetCode } from "./asset-code";

const vehicles = [
  { code: "VH-1", plate: "AB-1234" },
  { code: "VH-2", plate: "CD-5678" },
];
const equipment = [{ code: "EQ-1" }, { code: "EQ-2" }];

describe("resolveFleetAssetCode (ADR-048)", () => {
  it("acepta el código exacto", () => {
    expect(resolveFleetAssetCode("VEHICULO", "VH-1", vehicles)).toEqual({ ok: true, code: "VH-1", viaPlate: false });
  });

  it("normaliza mayúsculas y espacios al código canónico de la flota", () => {
    expect(resolveFleetAssetCode("VEHICULO", "  vh-2 ", vehicles)).toEqual({ ok: true, code: "VH-2", viaPlate: false });
    expect(resolveFleetAssetCode("EQUIPO", "eq-1", equipment)).toEqual({ ok: true, code: "EQ-1", viaPlate: false });
  });

  it("acepta la placa de un vehículo y guarda su código", () => {
    expect(resolveFleetAssetCode("VEHICULO", "ab-1234", vehicles)).toEqual({ ok: true, code: "VH-1", viaPlate: true });
  });

  it("no acepta la placa en un equipo", () => {
    const withPlate = [{ code: "EQ-9", plate: "ZZ-0001" }];
    expect(resolveFleetAssetCode("EQUIPO", "ZZ-0001", withPlate)).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("un código gana sobre una placa que coincide con el código de otro activo", () => {
    const tricky = [
      { code: "VH-1", plate: "VH-2" },
      { code: "VH-2", plate: "XY-0001" },
    ];
    expect(resolveFleetAssetCode("VEHICULO", "VH-2", tricky)).toEqual({ ok: true, code: "VH-2", viaPlate: false });
  });

  it("rechaza un código que no está en la flota, con el motivo", () => {
    const result = resolveFleetAssetCode("VEHICULO", "VH-99", vehicles);
    expect(result).toMatchObject({ ok: false, reason: "not_found" });
    if (!result.ok) expect(result.message).toContain("VH-99");
  });

  it("rechaza vacío o solo espacios", () => {
    expect(resolveFleetAssetCode("VEHICULO", "   ", vehicles)).toMatchObject({ ok: false, reason: "empty" });
    expect(resolveFleetAssetCode("EQUIPO", "", equipment)).toMatchObject({ ok: false, reason: "empty" });
  });

  it("una flota vacía rechaza todo", () => {
    expect(resolveFleetAssetCode("VEHICULO", "VH-1", [])).toMatchObject({ ok: false, reason: "not_found" });
  });

  it("si dos códigos coinciden solo por mayúsculas, prefiere el exacto y si no pide precisión", () => {
    const clash = [{ code: "vh-1" }, { code: "VH-1" }];
    expect(resolveFleetAssetCode("VEHICULO", "vh-1", clash)).toEqual({ ok: true, code: "vh-1", viaPlate: false });
    expect(resolveFleetAssetCode("VEHICULO", "Vh-1", clash)).toMatchObject({ ok: false, reason: "ambiguous" });
  });

  it("dos vehículos con la misma placa normalizada piden el código exacto", () => {
    const dup = [
      { code: "A", plate: "ab-1" },
      { code: "B", plate: "AB-1" },
    ];
    expect(resolveFleetAssetCode("VEHICULO", "ab-1", dup)).toMatchObject({ ok: false, reason: "ambiguous" });
  });
});

describe("isOrphanAssetCode y normalizeFleetCode (ADR-049)", () => {
  it("normaliza espacios y mayúsculas", () => {
    expect(normalizeFleetCode("  vh   -1 ")).toBe("VH -1");
    expect(normalizeFleetCode("vh-1")).toBe("VH-1");
  });

  it("un código que existe, aunque con otras mayúsculas o espacios, no es huérfano", () => {
    expect(isOrphanAssetCode("VEHICULO", "VH-1", vehicles)).toBe(false);
    expect(isOrphanAssetCode("VEHICULO", " vh-1 ", vehicles)).toBe(false);
    expect(isOrphanAssetCode("EQUIPO", "eq-2", equipment)).toBe(false);
  });

  it("un código inexistente o escrito como placa es huérfano", () => {
    expect(isOrphanAssetCode("VEHICULO", "VH-99", vehicles)).toBe(true);
    expect(isOrphanAssetCode("VEHICULO", "AB-1234", vehicles)).toBe(true);
    expect(isOrphanAssetCode("EQUIPO", "VH-1", equipment)).toBe(true);
    expect(isOrphanAssetCode("VEHICULO", "VH-1", [])).toBe(true);
  });
});
