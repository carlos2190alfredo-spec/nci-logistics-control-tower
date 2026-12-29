"use server";

import { toRecordId } from "@/lib/ids";
import { revalidatePath } from "next/cache";
import type { AvailabilityExceptionType } from "@/generated/prisma";
import { parseWeeklySchedule } from "@/lib/drivers/schedule";
import { actionError, actionOk, type ActionResult, idleActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

const VALID_EXCEPTION_TYPES: AvailabilityExceptionType[] = ["DAY_OFF", "VACATION", "SICK_LEAVE", "EXTRA_SHIFT", "CUSTOM_UNAVAILABLE"];
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Una ausencia se guarda como una fila por día; el tope evita cargar años por un error al escribir la fecha. */
const MAX_RANGE_DAYS = 92;
const DAY_MS = 86_400_000;

const calendarDay = (value: string): Date | null => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : null;
  // `2026-02-31` se desbordaría a marzo: el día debe ser el que se escribió.
  return date && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
};

export async function saveDriverScheduleAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const driverId = toRecordId(formData.get("driverId"));
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");
  const db = getDb();

  const driver = await db.driver.findFirst({ where: { id: driverId, tenantId: tenant.id } });
  if (!driver) return actionError("El conductor no existe.");

  const parsed = parseWeeklySchedule(formData);
  if ("error" in parsed) return actionError(parsed.error);

  // DB-14: el candado de la ficha serializa dos guardados; sin él, el segundo no ve las filas nuevas del primero.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driver.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR NO KEY UPDATE`;
    await tx.driverWorkSchedule.deleteMany({ where: { tenantId: tenant.id, driverId: driver.id } });
    await tx.driverWorkSchedule.createMany({
      data: parsed.schedules.map((entry) => ({ tenantId: tenant.id, driverId: driver.id, ...entry })),
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.schedule.saved",
      entity: "Driver",
      entityId: driver.id,
      after: { scheduleCount: parsed.schedules.length },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/drivers/${driver.id}/schedule`);
  return actionOk("Horario guardado.");
}

export async function addAvailabilityExceptionAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const read = (key: string) => String(formData.get(key) ?? "").trim();
  const driverId = toRecordId(read("driverId"));
  const dateStr = read("date");
  const untilStr = read("dateTo");
  const type = read("type") as AvailabilityExceptionType;
  const reason = read("reason") || null;
  const startTimeLocal = read("startTimeLocal") || null;
  const endTimeLocal = read("endTimeLocal") || null;

  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");

  if (!VALID_EXCEPTION_TYPES.includes(type)) return actionError("Elija el tipo de excepción.");
  const date = calendarDay(dateStr);
  const until = untilStr ? calendarDay(untilStr) : date;
  if (!date || !until) return actionError("Escriba una fecha válida.");
  const days = Math.round((until.getTime() - date.getTime()) / DAY_MS) + 1;
  if (days < 1) return actionError("La fecha final no puede ser anterior a la inicial.");
  if (days > MAX_RANGE_DAYS) return actionError(`Registre como máximo ${MAX_RANGE_DAYS} días de una vez.`);
  if (Boolean(startTimeLocal) !== Boolean(endTimeLocal)) {
    return actionError("Escriba la hora de inicio y la de fin, o ninguna (todo el día).");
  }
  if (startTimeLocal && (!TIME_REGEX.test(startTimeLocal) || !TIME_REGEX.test(endTimeLocal!) || startTimeLocal === endTimeLocal)) {
    return actionError("Las horas no son válidas.");
  }

  const db = getDb();
  const driver = await db.driver.findFirst({ where: { id: driverId, tenantId: tenant.id } });
  if (!driver) return actionError("El conductor no existe.");

  const added = await db.$transaction(async (tx) => {
    // El candado de la ficha evita que dos envíos a la vez dupliquen los mismos días.
    await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driver.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR NO KEY UPDATE`;
    const existing = await tx.driverAvailabilityException.findMany({
      where: { tenantId: tenant.id, driverId: driver.id, type, startTimeLocal, endTimeLocal, date: { gte: date, lte: until } },
      select: { date: true },
    });
    const taken = new Set(existing.map((row) => row.date.getTime()));
    const missing = Array.from({ length: days }, (_, index) => new Date(date.getTime() + index * DAY_MS)).filter(
      (day) => !taken.has(day.getTime()),
    );
    if (missing.length === 0) return 0;
    await tx.driverAvailabilityException.createMany({
      data: missing.map((day) => ({ tenantId: tenant.id, driverId: driver.id, date: day, type, reason, startTimeLocal, endTimeLocal })),
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.availability_exception.created",
      entity: "Driver",
      entityId: driver.id,
      after: { type, from: dateStr, to: untilStr || dateStr, days: missing.length },
    }, tx);
    return missing.length;
  });

  revalidatePath(`/t/${tenantSlug}/admin/drivers/${driver.id}/schedule`);
  if (added === 0) return actionOk("Esos días ya estaban registrados.");
  return actionOk(added === 1 ? "Excepción agregada." : `Excepción agregada: ${added} días.`);
}

export async function deleteAvailabilityExceptionAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const exceptionId = toRecordId(formData.get("exceptionId"));

  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");

  const db = getDb();

  const exception = await db.driverAvailabilityException.findFirst({
    where: { id: exceptionId, tenantId: tenant.id },
  });
  if (!exception) return actionError("La excepción no existe en su empresa.");

  await db.$transaction(async (tx) => {
    await tx.driverAvailabilityException.delete({ where: { id: exception.id } });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.availability_exception.deleted",
      entity: "DriverAvailabilityException",
      entityId: exception.id,
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/drivers/${exception.driverId}/schedule`);
  return idleActionResult;
}
