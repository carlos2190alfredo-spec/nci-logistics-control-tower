/** Lee el horario semanal del formulario (`MONDAY_start`, `MONDAY_end`…). PURO. */
import type { DayOfWeek } from "@/generated/prisma";

export const WEEK_DAYS: readonly DayOfWeek[] = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

export const DAY_LABELS: Record<DayOfWeek, string> = {
  MONDAY: "Lunes",
  TUESDAY: "Martes",
  WEDNESDAY: "Miércoles",
  THURSDAY: "Jueves",
  FRIDAY: "Viernes",
  SATURDAY: "Sábado",
  SUNDAY: "Domingo",
};

export type ScheduleEntry = {
  dayOfWeek: DayOfWeek;
  startTimeLocal: string;
  endTimeLocal: string;
  breakStartLocal: string | null;
  breakEndLocal: string | null;
  isActive: boolean;
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Un fin anterior al inicio es un turno que cruza medianoche; iguales no se admiten. */
export function parseWeeklySchedule(data: FormData): { schedules: ScheduleEntry[] } | { error: string } {
  const schedules: ScheduleEntry[] = [];
  for (const day of WEEK_DAYS) {
    const read = (field: string) => String(data.get(`${day}_${field}`) ?? "").trim();
    const [start, end, breakStart, breakEnd] = [read("start"), read("end"), read("breakStart"), read("breakEnd")];
    const isActive = read("active") === "true";
    if (!start && !end && !isActive) continue;
    const label = DAY_LABELS[day];
    if (!TIME.test(start) || !TIME.test(end)) return { error: `${label}: escriba la hora de inicio y de fin.` };
    if (start === end) return { error: `${label}: el inicio y el fin no pueden ser iguales.` };
    if (Boolean(breakStart) !== Boolean(breakEnd)) return { error: `${label}: el descanso necesita inicio y fin.` };
    if (breakStart && (!TIME.test(breakStart) || !TIME.test(breakEnd))) return { error: `${label}: descanso no válido.` };
    schedules.push({
      dayOfWeek: day,
      startTimeLocal: start,
      endTimeLocal: end,
      breakStartLocal: breakStart || null,
      breakEndLocal: breakEnd || null,
      isActive,
    });
  }
  return { schedules };
}
