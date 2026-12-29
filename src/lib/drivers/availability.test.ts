import { describe, expect, it } from "vitest";
import { availabilityWarning, driverAvailability, type WorkScheduleEntry } from "./availability";

// 2026-07-13 es lunes. Las horas van en hora de Panamá (UTC−5).
const monday = (time: string) => new Date(`2026-07-13T${time}:00-05:00`);
const day = new Date("2026-07-13T00:00:00.000Z");
const week: WorkScheduleEntry[] = [{ dayOfWeek: "MONDAY", startTimeLocal: "08:00", endTimeLocal: "17:00", isActive: true }];
const warning = (...args: Parameters<typeof driverAvailability>) => availabilityWarning(driverAvailability(...args));

describe("aviso de disponibilidad", () => {
  it("dentro del horario, o sin horario cargado, no avisa", () => {
    expect(warning(monday("10:00"), week, [])).toBeNull();
    expect(warning(monday("23:00"), [], [])).toBeNull();
  });

  it("fuera de la hora o en un día que no trabaja", () => {
    expect(warning(monday("20:00"), week, [])).toContain("fuera del horario");
    expect(warning(new Date("2026-07-14T10:00:00-05:00"), week, [])).toContain("fuera del horario");
  });

  it.each(["VACATION", "SICK_LEAVE", "DAY_OFF"])("una ausencia %s avisa aunque esté en horario", (type) => {
    expect(warning(monday("10:00"), week, [{ date: day, type }])).toMatch(/Aviso: el conductor tiene «/);
  });

  it("una ausencia por horas solo cuenta dentro de ellas", () => {
    const morning = [{ date: day, type: "CUSTOM_UNAVAILABLE", startTimeLocal: "08:00", endTimeLocal: "12:00" }];
    expect(warning(monday("09:00"), week, morning)).toContain("No disponible");
    expect(warning(monday("14:00"), week, morning)).toBeNull();
  });

  it("el turno extra anula el aviso de horario, no el de ausencia", () => {
    expect(warning(monday("20:00"), week, [{ date: day, type: "EXTRA_SHIFT" }])).toBeNull();
    expect(warning(monday("20:00"), week, [{ date: day, type: "EXTRA_SHIFT" }, { date: day, type: "VACATION" }])).toContain("Vacaciones");
  });

  it("un turno de noche cubre la madrugada del día siguiente", () => {
    const night: WorkScheduleEntry[] = [{ dayOfWeek: "MONDAY", startTimeLocal: "22:00", endTimeLocal: "06:00", isActive: true }];
    expect(driverAvailability(new Date("2026-07-14T03:00:00-05:00"), night, []).schedule).toBe("on");
  });
});
