"use server";

import { toRecordId } from "@/lib/ids";
import { revalidatePath } from "next/cache";
import type { AvailabilityExceptionType } from "@/generated/prisma";
import { parseWeeklySchedule } from "@/lib/drivers/schedule";
import { actionError, actionOk, type ActionResult, idleActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

const VALID_EXCEPTION_TYPES: AvailabilityExceptionType[] = ["DAY_OFF", "VACATION", "SICK_LEAVE", "EXTRA_SHIFT", "CUSTOM_UNAVAILABLE"];
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const ROLES = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER"] as const;

export async function saveDriverScheduleAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const driverId = toRecordId(formData.get("driverId"));
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...ROLES]);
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
  const type = read("type") as AvailabilityExceptionType;
  const reason = read("reason") || null;
  const startTimeLocal = read("startTimeLocal") || null;
  const endTimeLocal = read("endTimeLocal") || null;

  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...ROLES]);

  if (!VALID_EXCEPTION_TYPES.includes(type)) return actionError("Elija el tipo de excepción.");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? new Date(`${dateStr}T00:00:00.000Z`) : null;
  if (!date || Number.isNaN(date.getTime())) return actionError("Escriba una fecha válida.");
  if (Boolean(startTimeLocal) !== Boolean(endTimeLocal)) {
    return actionError("Escriba la hora de inicio y la de fin, o ninguna (todo el día).");
  }
  if (startTimeLocal && (!TIME_REGEX.test(startTimeLocal) || !TIME_REGEX.test(endTimeLocal!) || startTimeLocal === endTimeLocal)) {
    return actionError("Las horas no son válidas.");
  }

  const db = getDb();
  const driver = await db.driver.findFirst({ where: { id: driverId, tenantId: tenant.id } });
  if (!driver) return actionError("El conductor no existe.");

  await db.$transaction(async (tx) => {
    const exception = await tx.driverAvailabilityException.create({
      data: { tenantId: tenant.id, driverId: driver.id, date, type, reason, startTimeLocal, endTimeLocal },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.availability_exception.created",
      entity: "DriverAvailabilityException",
      entityId: exception.id,
      after: { type, date: dateStr },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/drivers/${driver.id}/schedule`);
  return actionOk("Excepción agregada.");
}

export async function deleteAvailabilityExceptionAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const exceptionId = toRecordId(formData.get("exceptionId"));

  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER",
  ]);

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
