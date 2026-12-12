import { describe, expect, it } from "vitest";
import { calendarElapsedDays, computeFreeTime } from "./free-time";

const NOW = new Date("2026-07-16T12:00:00.000Z");
/** Instante de hace `d - 1` días: con el día del evento como día 1, lleva `d` días transcurridos. */
const daysAgo = (d: number) => new Date(NOW.getTime() - (d - 1) * 24 * 60 * 60 * 1000);
const daysAhead = (d: number) => new Date(NOW.getTime() + d * 24 * 60 * 60 * 1000);

describe("container free-time / demurrage", () => {
  it("sin inicio => sin transcurso, sin riesgo", () => {
    const r = computeFreeTime({ startAt: null, freeDays: 5, ratePerDay: 100, now: NOW });
    expect(r.elapsedDays).toBe(0);
    expect(r.freeDaysRemaining).toBe(5);
    expect(r.amount).toBe(0);
    expect(r.risk).toBe("SIN_RIESGO");
  });

  it("inicio futuro => sin transcurso", () => {
    const r = computeFreeTime({ startAt: daysAhead(2), freeDays: 5, ratePerDay: 100, now: NOW });
    expect(r.elapsedDays).toBe(0);
    expect(r.risk).toBe("SIN_RIESGO");
  });

  it("dentro de días libres con margen => SIN_RIESGO", () => {
    const r = computeFreeTime({ startAt: daysAgo(1), freeDays: 5, ratePerDay: 100, now: NOW });
    expect(r.elapsedDays).toBe(1);
    expect(r.freeDaysConsumed).toBe(1);
    expect(r.freeDaysRemaining).toBe(4);
    expect(r.chargeableDays).toBe(0);
    expect(r.amount).toBe(0);
    expect(r.risk).toBe("SIN_RIESGO");
  });

  it("quedan 3 días libres => RIESGO_PROXIMO", () => {
    const r = computeFreeTime({ startAt: daysAgo(2), freeDays: 5, ratePerDay: 100, now: NOW });
    expect(r.freeDaysRemaining).toBe(3);
    expect(r.risk).toBe("RIESGO_PROXIMO");
  });

  it("queda 1 día libre => RIESGO_ALTO", () => {
    const r = computeFreeTime({ startAt: daysAgo(4), freeDays: 5, ratePerDay: 100, now: NOW });
    expect(r.freeDaysRemaining).toBe(1);
    expect(r.risk).toBe("RIESGO_ALTO");
  });

  it("excedido => CARGO_ACUMULANDOSE con monto correcto", () => {
    const r = computeFreeTime({ startAt: daysAgo(8), freeDays: 5, ratePerDay: 75, now: NOW });
    expect(r.elapsedDays).toBe(8);
    expect(r.freeDaysConsumed).toBe(5);
    expect(r.freeDaysRemaining).toBe(0);
    expect(r.chargeableDays).toBe(3);
    expect(r.amount).toBe(225);
    expect(r.risk).toBe("CARGO_ACUMULANDOSE");
  });

  it("con endAt => CARGO_CERRADO y cuenta hasta esa fecha", () => {
    const r = computeFreeTime({
      startAt: daysAgo(10),
      endAt: daysAgo(3),
      freeDays: 5,
      ratePerDay: 50,
      now: NOW,
    });
    // Ambos extremos cuentan: del día 1 al día 8 son 8 días.
    expect(r.elapsedDays).toBe(8);
    expect(r.chargeableDays).toBe(3);
    expect(r.amount).toBe(150);
    expect(r.risk).toBe("CARGO_CERRADO");
  });

  it("sin tarifa => amount null", () => {
    const r = computeFreeTime({ startAt: daysAgo(8), freeDays: 5, ratePerDay: null, now: NOW });
    expect(r.chargeableDays).toBe(3);
    expect(r.amount).toBeNull();
  });

  it("redondea el monto a 2 decimales", () => {
    const r = computeFreeTime({ startAt: daysAgo(7), freeDays: 5, ratePerDay: 33.333, now: NOW });
    expect(r.chargeableDays).toBe(2);
    expect(r.amount).toBe(66.67);
  });

  it("cuenta días de calendario de Panamá con el día del evento como día 1", () => {
    // Ejemplo de la auditoría: disponible el 1 a las 23:00, consulta el 7 a la 01:00.
    const start = new Date("2026-12-01T23:00:00-05:00");
    const now = new Date("2026-12-07T01:00:00-05:00");
    expect(calendarElapsedDays(start, now)).toBe(7);
    expect(computeFreeTime({ startAt: start, freeDays: 5, now }).chargeableDays).toBe(2);
    // Un campo de solo fecha (medianoche UTC) no se corre al día anterior.
    expect(calendarElapsedDays(new Date("2026-12-01T00:00:00Z"), now)).toBe(7);
    expect(calendarElapsedDays(new Date("2026-12-07T00:00:00Z"), now)).toBe(1);
    expect(calendarElapsedDays(new Date("2026-12-08T00:00:00Z"), now)).toBe(0);
  });
});
