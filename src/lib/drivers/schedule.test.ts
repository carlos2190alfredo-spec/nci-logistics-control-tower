import { describe, expect, it } from "vitest";
import { parseWeeklySchedule } from "./schedule";

const form = (entries: Record<string, string | undefined>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) if (value !== undefined) data.set(key, value);
  return data;
};

describe("horario semanal (COD-13)", () => {
  it("lee los siete días del formulario, incluidos turnos que cruzan medianoche", () => {
    const parsed = parseWeeklySchedule(
      form({
        MONDAY_start: "22:00",
        MONDAY_end: "06:00",
        MONDAY_active: "true",
        TUESDAY_start: "08:00",
        TUESDAY_end: "17:00",
        TUESDAY_breakStart: "12:00",
        TUESDAY_breakEnd: "13:00",
      }),
    );
    expect("schedules" in parsed && parsed.schedules).toEqual([
      { dayOfWeek: "MONDAY", startTimeLocal: "22:00", endTimeLocal: "06:00", breakStartLocal: null, breakEndLocal: null, isActive: true },
      { dayOfWeek: "TUESDAY", startTimeLocal: "08:00", endTimeLocal: "17:00", breakStartLocal: "12:00", breakEndLocal: "13:00", isActive: false },
    ]);
  });

  it("rechaza con un mensaje en vez de callar", () => {
    for (const bad of [
      { MONDAY_start: "08:00", MONDAY_end: "08:00", MONDAY_active: "true" },
      { MONDAY_start: "08:00", MONDAY_end: "", MONDAY_active: "true" },
      { MONDAY_start: "08:00", MONDAY_end: "17:00", MONDAY_breakStart: "12:00", MONDAY_active: "true" },
    ]) {
      expect(parseWeeklySchedule(form(bad))).toHaveProperty("error");
    }
  });
});
