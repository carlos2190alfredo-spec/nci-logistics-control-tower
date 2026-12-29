import { tenantCalendarDate } from "@/lib/datetime";
import { availabilityWarning, driverAvailability } from "@/lib/drivers/availability";
import type { Prisma } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";

/** Aviso (con espacio delante, para pegarlo al mensaje) si el conductor está ausente o fuera de horario en `at`. */
export async function driverAvailabilityNotice(
  tenantId: string,
  driverId: string,
  at: Date,
  db: Pick<Prisma.TransactionClient, "driverWorkSchedule" | "driverAvailabilityException"> = getDb(),
): Promise<string> {
  const date = tenantCalendarDate(at);
  if (!date) return "";
  const [schedules, exceptions] = await Promise.all([
    db.driverWorkSchedule.findMany({ where: { tenantId, driverId } }),
    db.driverAvailabilityException.findMany({ where: { tenantId, driverId, date } }),
  ]);
  const warning = availabilityWarning(driverAvailability(at, schedules, exceptions));
  return warning ? ` ${warning}` : "";
}
