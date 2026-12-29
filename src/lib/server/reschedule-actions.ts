"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { isInPast, parseTenantLocal, toTenantLocalInput } from "@/lib/datetime";
import { RESCHEDULABLE_TRIP_STATUSES, RESCHEDULE_NOTE_PREFIX } from "@/lib/domain/reschedule";
import { ASSIGNMENT_CONFLICT_WINDOW_MS } from "@/lib/domain/resource-conflict";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { mailCustomerAboutTrip, mailDriverAboutTrip } from "@/lib/server/party-mail";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { driverAvailabilityNotice } from "@/lib/server/driver-availability";
import { requiredText } from "@/lib/server/form-schemas";
import { findResourceConflict } from "@/lib/server/resource-conflicts";
import { tripStatusLabel } from "@/lib/ui/status";
import { formatDate, sentence } from "@/lib/utils";

const schema = z.object({
  tripId: z.string({ error: "Recargue la página." }).uuid("Recargue la página."),
  scheduledAt: z
    .string({ error: "Escriba la nueva fecha y hora." })
    .transform((value, ctx) => {
      const date = parseTenantLocal(value);
      if (!date) {
        ctx.addIssue({ code: "custom", message: "La nueva fecha no es válida." });
        return z.NEVER;
      }
      if (isInPast(date)) {
        ctx.addIssue({ code: "custom", message: "La nueva fecha ya pasó. Elija una fecha futura." });
        return z.NEVER;
      }
      return date;
    }),
  reason: requiredText("por qué se reprograma", 5, 1000),
});

/**
 * Cambia la fecha programada de un viaje (COD-12, ADR-065). El motivo es interno: el cliente solo
 * recibe la fecha nueva. Vuelve a revisar los choques de agenda con las filas bloqueadas.
 */
export async function rescheduleTripAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.trips.reschedule");
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { tripId, scheduledAt, reason } = form.data;
  const values = { scheduledAt: toTenantLocalInput(scheduledAt), reason };
  const rejectDate = (message: string) => actionError(message, { fieldErrors: { scheduledAt: message }, values });

  const outcome = await getDb().$transaction(async (tx) => {
    // Mismo orden de bloqueo que la asignación (viaje -> vehículo -> equipo -> conductor).
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM trips WHERE id = ${tripId}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    if (locked.length === 0) return { kind: "missing" as const };
    const trip = await tx.trip.findFirst({
      where: { id: tripId, tenantId: tenant.id },
      include: {
        vehicle: { select: { id: true, code: true } },
        equipment: { select: { id: true, code: true } },
        driver: { select: { id: true, code: true } },
      },
    });
    if (!trip) return { kind: "missing" as const };
    if (!RESCHEDULABLE_TRIP_STATUSES.includes(trip.status)) return { kind: "status" as const, status: trip.status };
    if (toTenantLocalInput(trip.scheduledAt) === values.scheduledAt) return { kind: "same" as const };

    const { vehicle, equipment, driver } = trip;
    if (vehicle) await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${vehicle.id}::uuid FOR UPDATE`;
    if (equipment) await tx.$queryRaw`SELECT id FROM equipment WHERE id = ${equipment.id}::uuid FOR UPDATE`;
    if (driver) await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driver.id}::uuid FOR UPDATE`;
    const conflict = await findResourceConflict(tx, {
      tenantId: tenant.id,
      tripId: trip.id,
      vehicle,
      equipment,
      driver,
      requested: { start: scheduledAt, durationSeconds: trip.expectedDuration },
      now: new Date(),
    });
    if (conflict) return { kind: "conflict" as const, ...conflict };

    // La llegada estimada se calculó para la fecha anterior: se borra en vez de dejarla vieja (ADR-058).
    await tx.trip.update({ where: { id: trip.id }, data: { scheduledAt, eta: null } });
    await tx.tripAssignment.updateMany({
      where: { tenantId: tenant.id, tripId: trip.id, active: true },
      data: { scheduledAt },
    });
    await tx.tripEvent.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        actorId: user.id,
        fromStatus: trip.status,
        toStatus: trip.status,
        note: sentence(`${RESCHEDULE_NOTE_PREFIX} ${formatDate(scheduledAt)}`),
        reason,
        visibleToCustomer: true,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.reschedule",
      entity: "Trip",
      entityId: trip.id,
      before: { scheduledAt: trip.scheduledAt.toISOString() },
      after: { scheduledAt: scheduledAt.toISOString(), reason },
    }, tx);
    const notice = driver ? await driverAvailabilityNotice(tenant.id, driver.id, scheduledAt, tx) : "";
    return { kind: "ok" as const, trip, notice };
  });

  if (outcome.kind === "missing") return actionError("El viaje no existe o no pertenece a esta empresa.");
  if (outcome.kind === "status") {
    return actionError(
      `Ya no se puede reprogramar: el viaje está en "${tripStatusLabel[outcome.status]}". Solo antes de salir al origen o tras una entrega fallida.`,
      { values },
    );
  }
  if (outcome.kind === "same") return rejectDate("Esa ya es la fecha programada.");
  if (outcome.kind === "conflict") {
    return rejectDate(
      `Conflicto de agenda: ${outcome.resource} ya está asignado al viaje ${outcome.reference}, a menos de ${ASSIGNMENT_CONFLICT_WINDOW_MS / 3_600_000} h o todavía sin terminar.`,
    );
  }

  const { trip } = outcome;
  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "PORTAL",
    recipient: "customer",
    subject: `${trip.reference}: servicio reprogramado`,
    body: sentence(`${RESCHEDULE_NOTE_PREFIX} ${formatDate(scheduledAt)}`),
  });
  await mailCustomerAboutTrip({ tenantId: tenant.id, tripId: trip.id, event: "rescheduled" });
  await mailDriverAboutTrip({ tenantId: tenant.id, tripId: trip.id, event: "rescheduled" });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(`${sentence(`${trip.reference} reprogramado para el ${formatDate(scheduledAt)}`)}${outcome.notice}`);
}
