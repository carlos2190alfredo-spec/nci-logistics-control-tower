import { describe, expect, it } from "vitest";
import { chargeTime, containerClocks, type ContainerClockInput } from "./clocks";

const NOW = new Date("2026-12-10T12:00:00-05:00");
const day = (d: number) => new Date(`2026-12-${String(d).padStart(2, "0")}T00:00:00Z`);
const base: ContainerClockInput = {
  status: "EN_TERMINAL",
  availableAt: null,
  gateOutAt: null,
  emptyReturnedAt: null,
  freeDays: null,
  demurrageFreeDays: null,
  detentionFreeDays: null,
};

describe("relojes de demora y detención (D4)", () => {
  it("la demora corre desde disponible y la detención desde el gate-out, cada una con sus días libres", () => {
    const clocks = containerClocks(
      { ...base, availableAt: day(1), gateOutAt: day(6), demurrageFreeDays: 2, detentionFreeDays: 7 },
      NOW,
    );
    expect(clocks.demurrage.result).toMatchObject({ elapsedDays: 6, chargeableDays: 4, risk: "CARGO_CERRADO" });
    expect(clocks.detention.result).toMatchObject({ elapsedDays: 5, freeDaysRemaining: 2, risk: "RIESGO_PROXIMO" });
    expect(clocks.current).toBe(clocks.detention);
  });

  it("un contenedor en terminal muestra su contador de demora", () => {
    const clocks = containerClocks({ ...base, availableAt: day(8), demurrageFreeDays: 5 }, NOW);
    expect(clocks.current).toBe(clocks.demurrage);
    expect(clocks.demurrage.result?.freeDaysRemaining).toBe(2);
    expect(clocks.detention.result).toBeNull();
  });

  it("los contenedores anteriores usan sus días libres en los dos relojes", () => {
    const clocks = containerClocks({ ...base, availableAt: day(1), gateOutAt: day(2), freeDays: 3 }, NOW);
    expect([clocks.demurrage.freeDays, clocks.detention.freeDays]).toEqual([3, 3]);
  });

  it("sin fecha de disponible no inventa la demora; cancelado no acumula", () => {
    expect(containerClocks({ ...base, gateOutAt: day(2), freeDays: 3 }, NOW).demurrage.result).toBeNull();
    const cancelled = containerClocks({ ...base, status: "CANCELADO", availableAt: day(1), freeDays: 3 }, NOW);
    expect(cancelled.current).toBeNull();
    expect(cancelled.demurrage.result).toBeNull();
  });

  it("el monto del cargo sale de su reloj, y se congela en su fecha de cierre", () => {
    const container = { ...base, availableAt: day(1), gateOutAt: day(6), demurrageFreeDays: 2 };
    const charge = { type: "DEMURRAGE" as const, startAt: null, endAt: null, freeDays: 2, ratePerDay: 100.5 };
    expect(chargeTime(charge, container, NOW)).toMatchObject({ chargeableDays: 4, amount: 402 });
    expect(chargeTime({ ...charge, endAt: day(3) }, container, NOW)).toMatchObject({ chargeableDays: 1, amount: 100.5 });
    expect(chargeTime({ ...charge, type: "ESPERA" }, container, NOW)).toBeNull();
  });
});
