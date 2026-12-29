import { PANAMA_TZ, tenantLocalDate, tenantLocalTime, tenantLocalWeekday } from "@/lib/datetime";
import type { DayOfWeek } from "@/generated/prisma";

/**
 * Disponibilidad de un conductor en un momento: ausencias registradas y horario semanal, leídos en la hora de pared
 * de la empresa. La usan la recomendación y los avisos al asignar, cambiar en ruta y reprogramar (ADR-087).
 */
export type WorkScheduleEntry = {
  dayOfWeek: DayOfWeek;
  startTimeLocal: string;
  endTimeLocal: string;
  breakStartLocal?: string | null;
  breakEndLocal?: string | null;
  isActive: boolean;
};

export type AvailabilityEntry = {
  /** Día de calendario (medianoche UTC). */
  date: Date;
  type: string;
  startTimeLocal?: string | null;
  endTimeLocal?: string | null;
};

export type DriverAvailability = {
  /** Tipo de la ausencia que cubre ese momento, o `null`. */
  absence: string | null;
  /** Hay un turno extra registrado para ese momento: el horario semanal no penaliza. */
  extraShift: boolean;
  /** `none`: no hay horario para ese día. `rest`: tiene horario semanal y ese día no trabaja. */
  schedule: "on" | "off" | "rest" | "none";
  onBreak: boolean;
};

export const AVAILABILITY_TYPE_LABELS: Record<string, string> = {
  DAY_OFF: "Día libre",
  VACATION: "Vacaciones",
  SICK_LEAVE: "Incapacidad",
  EXTRA_SHIFT: "Turno extra",
  CUSTOM_UNAVAILABLE: "No disponible",
};

const DAYS: DayOfWeek[] = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

const isTimeInRange = (time: string, start: string, end: string) => time >= start && time <= end;
/** Ventana horaria que puede cruzar medianoche. */
const isTimeInWindow = (time: string, start: string, end: string) =>
  end < start ? time >= start || time <= end : isTimeInRange(time, start, end);

export function driverAvailability(
  at: Date,
  schedules: readonly WorkScheduleEntry[],
  exceptions: readonly AvailabilityEntry[],
  tz: string = PANAMA_TZ,
): DriverAvailability {
  // Día, hora y fecha en la zona de la EMPRESA, no la del servidor: un horario "lunes 06:00-20:00" se compara con la
  // hora de pared de Panamá aunque el proceso corra en UTC.
  const weekday = tenantLocalWeekday(at, tz);
  const time = tenantLocalTime(at, tz);
  const date = tenantLocalDate(at, tz);

  const scheduleOf = (day: number) => schedules.find((entry) => entry.dayOfWeek === DAYS[day] && entry.isActive);
  // Un turno nocturno empieza el día anterior: la madrugada del martes pertenece al horario del lunes.
  const overnight = weekday === null ? undefined : scheduleOf((weekday + 6) % 7);
  const fromYesterday = overnight && overnight.endTimeLocal < overnight.startTimeLocal && time <= overnight.endTimeLocal ? overnight : undefined;
  const schedule = fromYesterday ?? (weekday === null ? undefined : scheduleOf(weekday));

  let state: DriverAvailability["schedule"] = schedules.some((entry) => entry.isActive) ? "rest" : "none";
  if (schedule) {
    const onShift =
      Boolean(fromYesterday) ||
      (schedule.endTimeLocal < schedule.startTimeLocal
        ? time >= schedule.startTimeLocal
        : isTimeInRange(time, schedule.startTimeLocal, schedule.endTimeLocal));
    state = onShift ? "on" : "off";
  }
  const onBreak = Boolean(
    schedule?.breakStartLocal && schedule.breakEndLocal && isTimeInWindow(time, schedule.breakStartLocal, schedule.breakEndLocal),
  );

  // Todas las del día; las que traen horas solo cuentan dentro de ellas.
  const current = exceptions.filter(
    (entry) =>
      entry.date.toISOString().slice(0, 10) === date &&
      (!entry.startTimeLocal || !entry.endTimeLocal || isTimeInWindow(time, entry.startTimeLocal, entry.endTimeLocal)),
  );
  const absence = current.find((entry) => entry.type !== "EXTRA_SHIFT")?.type ?? null;
  return { absence, extraShift: current.some((entry) => entry.type === "EXTRA_SHIFT"), schedule: state, onBreak };
}

/** Lo que conviene saber antes de darle un viaje. Avisa, no bloquea; sin horario cargado no hay nada que avisar. */
export function availabilityWarning(availability: DriverAvailability): string | null {
  if (availability.absence) {
    const label = AVAILABILITY_TYPE_LABELS[availability.absence] ?? availability.absence;
    return `Aviso: el conductor tiene «${label}» registrado en esa fecha.`;
  }
  if (availability.extraShift) return null;
  return availability.schedule === "off" || availability.schedule === "rest"
    ? "Aviso: esa hora está fuera del horario del conductor."
    : null;
}
