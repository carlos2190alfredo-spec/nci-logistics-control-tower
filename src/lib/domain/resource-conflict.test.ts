import { describe, expect, it } from "vitest";
import { resourceConflict, type OtherTrip } from "./resource-conflict";

const at = (time: string) => new Date(`2026-12-10T${time}:00-05:00`);
const other = (start: string, extra: Partial<OtherTrip> = {}): OtherTrip => ({
  scheduledAt: at(start),
  expectedDuration: 3600,
  status: "ASSIGNED",
  ...extra,
});
const next = (start: string, hours = 1) => ({ start: at(start), durationSeconds: hours * 3600 });

describe("solape de recursos (DB-05)", () => {
  it("conserva la separación mínima de 6 horas entre salidas", () => {
    expect(resourceConflict(next("12:00"), other("06:00"), at("05:00"))).toBe(true);
    expect(resourceConflict(next("12:01"), other("06:00"), at("05:00"))).toBe(false);
  });

  it("un viaje más largo que 6 horas sigue ocupando el recurso", () => {
    expect(resourceConflict(next("15:00"), other("06:00", { expectedDuration: 12 * 3600 }), at("05:00"))).toBe(true);
  });

  it("un viaje en curso y atrasado sigue ocupando el recurso", () => {
    const running = other("06:00", { status: "IN_TRANSIT" });
    expect(resourceConflict(next("14:00"), running, at("13:00"))).toBe(true);
    expect(resourceConflict(next("14:00"), other("06:00"), at("13:00"))).toBe(false);
  });

  it("un viaje en curso no impide programar para otro día", () => {
    const running = other("06:00", { status: "IN_TRANSIT" });
    const tomorrow = { start: new Date("2026-12-12T08:00:00-05:00"), durationSeconds: 3600 };
    expect(resourceConflict(tomorrow, running, at("13:00"))).toBe(false);
  });

  it("un viaje ya entregado no se alarga por su duración prevista", () => {
    const done = other("06:00", { status: "DELIVERED", expectedDuration: 12 * 3600 });
    expect(resourceConflict(next("15:00"), done, at("13:00"))).toBe(false);
  });
});
