import { describe, expect, it } from "vitest";
import {
  HAZMAT_SEQUENCE,
  canApproveHazmat, hazmatEditable, hazmatNeedsApproval, canTransitionHazmat,
  nextHazmatStatuses,
} from "./lifecycle";

describe("hazmat lifecycle", () => {
  it("desde ORDEN_RECIBIDA avanza al siguiente + CANCELADA", () => {
    expect(nextHazmatStatuses("ORDEN_RECIBIDA")).toEqual(["VALIDACION_CLIENTE", "CANCELADA"]);
  });

  it("permite avanzar en secuencia", () => {
    expect(canTransitionHazmat("APROBACION_OPERACIONAL", "PROGRAMADA")).toBe(true);
    expect(canTransitionHazmat("APROBACION_OPERACIONAL", "CANCELADA")).toBe(true);
  });

  it("rechaza saltos fuera de secuencia", () => {
    expect(canTransitionHazmat("ORDEN_RECIBIDA", "UNIDAD_DESPACHADA")).toBe(false);
    expect(canTransitionHazmat("EN_TRANSITO", "ORDEN_RECIBIDA")).toBe(false);
  });

  it("estados terminales no avanzan", () => {
    expect(nextHazmatStatuses("EXPEDIENTE_CERRADO")).toEqual([]);
    expect(nextHazmatStatuses("CANCELADA")).toEqual([]);
  });

  it("la secuencia es única y no contiene CANCELADA", () => {
    expect(HAZMAT_SEQUENCE).not.toContain("CANCELADA");
    expect(new Set(HAZMAT_SEQUENCE).size).toBe(HAZMAT_SEQUENCE.length);
  });
});

describe("aprobación hazmat (COD-15)", () => {
  it("solo desde «Elegibilidad calculada» (o una aprobación heredada sin firma) y una sola vez", () => {
    expect(canApproveHazmat("ELEGIBILIDAD_CALCULADA", null)).toBe(true);
    expect(canApproveHazmat("APROBACION_OPERACIONAL", null)).toBe(true);
    expect(canApproveHazmat("ORDEN_RECIBIDA", null)).toBe(false);
    expect(canApproveHazmat("CANCELADA", null)).toBe(false);
    expect(canApproveHazmat("ELEGIBILIDAD_CALCULADA", new Date())).toBe(false);
    expect(canApproveHazmat("UNIDAD_DESPACHADA", null)).toBe(false);
  });

  it("no se avanza de la aprobación sin firma, y la orden se corrige solo antes de despachar", () => {
    expect(hazmatNeedsApproval("APROBACION_OPERACIONAL")).toBe(false);
    expect(hazmatNeedsApproval("PROGRAMADA")).toBe(true);
    expect(hazmatNeedsApproval("CANCELADA")).toBe(false);
    expect(hazmatEditable("PROGRAMADA")).toBe(true);
    expect(hazmatEditable("UNIDAD_DESPACHADA")).toBe(false);
    expect(hazmatEditable("CANCELADA")).toBe(false);
  });
});
