import { describe, expect, it } from "vitest";
import {
  MAX_RATE_MINOR,
  buildBillingBoard,
  formatMinor,
  itbmsMinor,
  minorToPlain,
  parseMoneyToMinor,
  type BillingRate,
  type BillingTrip,
} from "@/lib/finance/billing";

describe("dinero en unidades mínimas (ADR-042)", () => {
  it("interpreta montos válidos sin coma flotante", () => {
    expect(parseMoneyToMinor("1250")).toBe(125000);
    expect(parseMoneyToMinor("1250.5")).toBe(125050);
    expect(parseMoneyToMinor("1,250.50")).toBe(125050);
    expect(parseMoneyToMinor(" $ 0.07 ")).toBe(7);
    expect(parseMoneyToMinor("19.99")).toBe(1999);
    expect(parseMoneyToMinor("1000000")).toBe(MAX_RATE_MINOR);
  });

  it("rechaza lo que no es un monto positivo con hasta 2 decimales", () => {
    for (const bad of ["", "0", "0.00", "-5", "1.234", "1,2", "12,50", "1e3", "abc", "1.2.3", "1000000.01", "NaN", "Infinity", null, undefined]) {
      expect(parseMoneyToMinor(bad as string), String(bad)).toBeNull();
    }
  });

  it("formatea con separador de miles y dos decimales", () => {
    expect(formatMinor(125050)).toBe("1,250.50");
    expect(formatMinor(5)).toBe("0.05");
    expect(formatMinor(100000000)).toBe("1,000,000.00");
    expect(minorToPlain(125050)).toBe("1250.50");
  });

  it("calcula el ITBMS 7 % con redondeo half-up en centavos", () => {
    expect(itbmsMinor(10000)).toBe(700);
    expect(itbmsMinor(1)).toBe(0); // 0,07 centavos
    expect(itbmsMinor(8)).toBe(1); // 0,56 → 1
    expect(itbmsMinor(7)).toBe(0); // 0,49 → 0
    expect(itbmsMinor(125050)).toBe(8754); // 8753,5 → 8754
    expect(itbmsMinor(-1)).toBe(0);
    expect(itbmsMinor(Number.NaN)).toBe(0);
  });
});

const trip = (over: Partial<BillingTrip> & { id: string }): BillingTrip => ({
  reference: over.id.toUpperCase(),
  customerAccountId: "c1",
  serviceTypeId: "s1",
  closedAt: new Date("2026-12-01T10:00:00Z"),
  status: "CLOSED",
  ...over,
});
const rate = (over: Partial<BillingRate> = {}): BillingRate => ({ customerAccountId: "c1", serviceTypeId: "s1", amountMinor: 50000, currency: "USD", active: true, ...over });

describe("tablero «Listo para facturar» (ADR-042)", () => {
  it("solo cuenta viajes CLOSED y separa listos, sin tarifa y ya facturados", () => {
    const trips = [
      trip({ id: "a" }),
      trip({ id: "b", customerAccountId: "c2" }), // sin tarifa
      trip({ id: "c" }), // facturado
      trip({ id: "d", status: "EVIDENCE_APPROVED" }), // aún no cerrado
      trip({ id: "e", status: "DELIVERED" }),
    ];
    const board = buildBillingBoard(trips, [rate()], new Set(["c"]));
    expect(board.ready.map((t) => t.id)).toEqual(["a"]);
    expect(board.missingRate.map((t) => t.id)).toEqual(["b"]);
    expect(board.billedCount).toBe(1);
    expect(board.ready[0]).toMatchObject({ amountMinor: 50000, itbmsMinor: 3500, totalMinor: 53500, currency: "USD" });
  });

  it("una tarifa inactiva equivale a no tener tarifa", () => {
    const board = buildBillingBoard([trip({ id: "a" })], [rate({ active: false })], new Set());
    expect(board.ready).toHaveLength(0);
    expect(board.missingRate.map((t) => t.id)).toEqual(["a"]);
  });

  it("la tarifa depende del par cliente × tipo de servicio", () => {
    const rates = [rate({ amountMinor: 10000 }), rate({ serviceTypeId: "s2", amountMinor: 20000 })];
    const board = buildBillingBoard([trip({ id: "a" }), trip({ id: "b", serviceTypeId: "s2" }), trip({ id: "c", serviceTypeId: "s3" })], rates, new Set());
    expect(board.ready.map((t) => [t.id, t.amountMinor])).toEqual([["a", 10000], ["b", 20000]]);
    expect(board.missingRate.map((t) => t.id)).toEqual(["c"]);
  });

  it("ordena por fecha de cierre y luego por referencia", () => {
    const board = buildBillingBoard(
      [trip({ id: "z", closedAt: new Date("2026-12-02T00:00:00Z") }), trip({ id: "b", closedAt: new Date("2026-12-01T00:00:00Z") }), trip({ id: "a", closedAt: new Date("2026-12-01T00:00:00Z") })],
      [rate()],
      new Set(),
    );
    expect(board.ready.map((t) => t.id)).toEqual(["a", "b", "z"]);
  });
});
