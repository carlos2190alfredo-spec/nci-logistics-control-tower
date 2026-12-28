import { describe, expect, it } from "vitest";
import { computeExpiry, daysBetween, documentBlocksNow, reconcileStatus, DEFAULT_ALERT_DAYS, parseAlertDays } from "./expiry";

const NOW = new Date("2026-07-16T12:00:00.000Z");
const inDays = (d: number) => new Date(NOW.getTime() + d * 24 * 60 * 60 * 1000);
const ALERTS = [120, 90, 60, 30, 15, 7, 3];

describe("compliance expiry", () => {
  it("sin fecha de vencimiento => SIN_VENCIMIENTO", () => {
    const r = computeExpiry({ expiresAt: null, alertDaysBefore: ALERTS, now: NOW });
    expect(r.derived).toBe("SIN_VENCIMIENTO");
    expect(r.daysUntilExpiry).toBeNull();
  });

  it("fecha futura lejana => VIGENTE", () => {
    const r = computeExpiry({ expiresAt: inDays(200), alertDaysBefore: ALERTS, now: NOW });
    expect(r.derived).toBe("VIGENTE");
    expect(r.crossedThreshold).toBeNull();
    expect(r.daysUntilExpiry).toBe(200);
  });

  it("dentro de la ventana de 30 días => PROXIMO_A_VENCER con umbral 30", () => {
    const r = computeExpiry({ expiresAt: inDays(28), alertDaysBefore: ALERTS, now: NOW });
    expect(r.derived).toBe("PROXIMO_A_VENCER");
    expect(r.crossedThreshold).toBe(30);
  });

  it("elige el umbral más cercano cuando cruza varios", () => {
    const r = computeExpiry({ expiresAt: inDays(2), alertDaysBefore: ALERTS, now: NOW });
    expect(r.derived).toBe("PROXIMO_A_VENCER");
    expect(r.crossedThreshold).toBe(3);
  });

  it("fecha pasada => VENCIDO con días negativos", () => {
    const r = computeExpiry({ expiresAt: inDays(-5), alertDaysBefore: ALERTS, now: NOW });
    expect(r.derived).toBe("VENCIDO");
    expect(r.daysUntilExpiry).toBeLessThanOrEqual(0);
  });

  // El vencimiento es un día de calendario de Panamá (campo de solo fecha, guardado a medianoche UTC).
  it("el día del vencimiento sigue vigente hasta el final del día de Panamá", () => {
    const expiresAt = new Date("2026-07-16T00:00:00.000Z");
    for (const now of ["2026-07-16T00:30:00-05:00", "2026-07-16T23:59:00-05:00"]) {
      const r = computeExpiry({ expiresAt, alertDaysBefore: ALERTS, now: new Date(now) });
      expect(r.derived).toBe("PROXIMO_A_VENCER");
      expect(r.daysUntilExpiry).toBe(0);
    }
    const next = computeExpiry({ expiresAt, alertDaysBefore: ALERTS, now: new Date("2026-07-17T00:00:00-05:00") });
    expect(next.derived).toBe("VENCIDO");
    expect(next.daysUntilExpiry).toBe(-1);
  });

  it("sin ventanas de alerta => nunca PROXIMO_A_VENCER", () => {
    const r = computeExpiry({ expiresAt: inDays(1), alertDaysBefore: [], now: NOW });
    expect(r.derived).toBe("VIGENTE");
  });

  it("daysBetween cuenta días de calendario de Panamá, no bloques de 24 horas", () => {
    expect(daysBetween(NOW, inDays(1))).toBe(1);
    expect(daysBetween(new Date("2026-07-16T23:00:00-05:00"), new Date("2026-07-17T00:00:00.000Z"))).toBe(1);
  });

  describe("reconcileStatus", () => {
    it("respeta overrides manuales terminales", () => {
      expect(reconcileStatus("RECHAZADO", "VIGENTE")).toBe("RECHAZADO");
      expect(reconcileStatus("SUSPENDIDO", "VIGENTE")).toBe("SUSPENDIDO");
      expect(reconcileStatus("NO_APLICABLE", "VENCIDO")).toBe("NO_APLICABLE");
      expect(reconcileStatus("REEMPLAZADO", "VENCIDO")).toBe("REEMPLAZADO");
    });

    // D5: «Pendiente» avisa y no bloquea; un documento vencido sí, aunque nadie lo haya verificado.
    it("un documento sin verificar vence igual, y mientras no venza sigue Pendiente", () => {
      for (const manual of ["PENDIENTE", "EN_REVISION"] as const) {
        expect(reconcileStatus(manual, "VENCIDO")).toBe("VENCIDO");
        expect(reconcileStatus(manual, "PROXIMO_A_VENCER")).toBe(manual);
        expect(reconcileStatus(manual, "VIGENTE")).toBe(manual);
      }
    });

    it("deriva por fechas cuando el estado guardado no es override", () => {
      expect(reconcileStatus("VIGENTE", "VENCIDO")).toBe("VENCIDO");
      expect(reconcileStatus("VIGENTE", "PROXIMO_A_VENCER")).toBe("PROXIMO_A_VENCER");
      expect(reconcileStatus("VENCIDO", "VIGENTE")).toBe("VIGENTE");
    });
  });

  describe("documentBlocksNow", () => {
    it("no bloquea si blocksDispatch es false", () => {
      expect(documentBlocksNow({ blocksDispatch: false, status: "VENCIDO" })).toBe(false);
    });
    it("bloquea documento vencido/suspendido/rechazado que marca bloqueo", () => {
      expect(documentBlocksNow({ blocksDispatch: true, status: "VENCIDO" })).toBe(true);
      expect(documentBlocksNow({ blocksDispatch: true, status: "SUSPENDIDO" })).toBe(true);
      expect(documentBlocksNow({ blocksDispatch: true, status: "RECHAZADO" })).toBe(true);
    });
    it("no bloquea documento vigente aunque marque bloqueo", () => {
      expect(documentBlocksNow({ blocksDispatch: true, status: "VIGENTE" })).toBe(false);
    });
  });

  describe("parseAlertDays", () => {
    it("ordena, quita repetidos y usa los de siempre si viene vacío", () => {
      expect(parseAlertDays("7, 30;15  30")).toEqual([30, 15, 7]);
      expect(parseAlertDays("  ")).toEqual(DEFAULT_ALERT_DAYS);
      expect(parseAlertDays("0")).toEqual([0]);
    });
    it("rechaza lo que no sean días", () => {
      for (const text of ["-3", "treinta", "1.5", "4000", "1 2 3 4 5 6 7 8 9 10 11 12 13"]) expect(parseAlertDays(text), text).toBeNull();
    });
  });
});
