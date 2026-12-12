/**
 * Registro y corrección de las fechas de un contenedor (FIN-04). PURO: recibe días `YYYY-MM-DD` de Panamá y devuelve
 * instantes, sin inventar fechas futuras ni un orden imposible.
 */
import { eventDay, parseTenantLocal, tenantLocalDate } from "@/lib/datetime";

export type ContainerDates = { availableAt: Date | null; gateOutAt: Date | null; emptyReturnedAt: Date | null };
export type ContainerDays = { availableAt: string; gateOutAt: string; emptyReturnedAt: string };

export function parseContainerDates(
  days: ContainerDays,
  previous: ContainerDates,
  now: Date,
): { dates: ContainerDates } | { error: string } {
  const today = tenantLocalDate(now);
  const read = (key: keyof ContainerDates): Date | null | undefined => {
    const day = days[key];
    if (!day) return null;
    // Sin cambio de día se conserva la hora exacta ya registrada.
    const before = previous[key];
    if (before && eventDay(before) === day) return before;
    return parseTenantLocal(`${day}T12:00`) ?? undefined;
  };
  const availableAt = read("availableAt");
  const gateOutAt = read("gateOutAt");
  const emptyReturnedAt = read("emptyReturnedAt");
  if (availableAt === undefined || gateOutAt === undefined || emptyReturnedAt === undefined) {
    return { error: "Hay una fecha no válida." };
  }
  if (days.gateOutAt > today || days.emptyReturnedAt > today) {
    return { error: "La salida y la devolución no pueden tener fecha futura." };
  }
  if (days.emptyReturnedAt && !days.gateOutAt) return { error: "Para registrar la devolución falta la salida (gate-out)." };
  if (days.availableAt && days.gateOutAt && days.gateOutAt < days.availableAt) {
    return { error: "La salida no puede ser anterior a la fecha de disponible." };
  }
  if (days.emptyReturnedAt && days.emptyReturnedAt < days.gateOutAt) {
    return { error: "La devolución no puede ser anterior a la salida." };
  }
  return { dates: { availableAt, gateOutAt, emptyReturnedAt } };
}

/** Días libres: vacío = sin dato propio; entero entre 0 y 365. */
export function parseFreeDays(value: string): number | null | undefined {
  if (!value) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : undefined;
}
