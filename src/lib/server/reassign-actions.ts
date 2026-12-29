"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { TripStatus } from "@/generated/prisma";
import { parseForm } from "@/lib/catalog/form";
import { IN_ROUTE_REASSIGN_NOTE_PREFIX, IN_ROUTE_REASSIGNABLE_STATUSES } from "@/lib/domain/reassign";
import { ASSIGNMENT_CONFLICT_WINDOW_MS } from "@/lib/domain/resource-conflict";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { checkDispatchGates, lockAndRecheckResources } from "@/lib/server/dispatch-gates";
import { driverAvailabilityNotice } from "@/lib/server/driver-availability";
import { requiredText } from "@/lib/server/form-schemas";
import { mailDriverAboutTrip } from "@/lib/server/party-mail";
import { findResourceConflict } from "@/lib/server/resource-conflicts";
import { tripStatusLabel } from "@/lib/ui/status";

const schema = z.object({
  tripId: z.string({ error: "Recargue la página." }),
  vehicleId: z.string({ error: "Elija el vehículo." }).uuid("Elija el vehículo."),
  equipmentId: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.string().uuid("Elija el equipo.").optional()),
  driverId: z.string({ error: "Elija el conductor." }).uuid("Elija el conductor."),
  reason: requiredText("por qué se cambia", 5, 1000),
});

const notFound = "El viaje no existe o no pertenece a esta empresa.";

/**
 * Cambia unidad, equipo o conductor con el viaje ya en la calle (ADR-072). El viaje conserva su estado; el motivo es
 * interno y el cliente no ve un hito nuevo. Repite las guardas de la asignación sobre la combinación resultante.
 */
export async function reassignInRouteAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.trips.reassignInRoute");
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { vehicleId, equipmentId, driverId, reason } = form.data;
  const values = { vehicleId, equipmentId: equipmentId ?? "", driverId, reason };
  const fail = (message: string) => actionError(message, { values });
  const wrongStatus = (status: TripStatus) =>
    fail(`No se puede cambiar en ruta: el viaje está en "${tripStatusLabel[status]}". Solo desde que sale al origen y hasta que se entrega.`);

  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: toRecordId(form.data.tripId), tenantId: tenant.id },
    include: { serviceType: true, driver: true, vehicle: true, equipment: true },
  });
  if (!trip) return fail(notFound);
  if (!IN_ROUTE_REASSIGNABLE_STATUSES.includes(trip.status)) return wrongStatus(trip.status);
  if (trip.vehicleId === vehicleId && (trip.equipmentId ?? undefined) === equipmentId && trip.driverId === driverId) {
    return fail("No hay ningún cambio: elija otra unidad, equipo o conductor.");
  }
  if (trip.serviceType.requiresEquipment && !equipmentId) return fail("Seleccione el equipo: este servicio lo requiere.");

  const [vehicle, equipment, driver] = await Promise.all([
    db.vehicle.findFirst({ where: { id: vehicleId, tenantId: tenant.id } }),
    equipmentId ? db.equipment.findFirst({ where: { id: equipmentId, tenantId: tenant.id } }) : Promise.resolve(null),
    db.driver.findFirst({ where: { id: driverId, tenantId: tenant.id } }),
  ]);
  if (!vehicle || !driver || (equipmentId && !equipment)) return fail("Vehículo, equipo o conductor no encontrado en esta empresa.");

  const now = new Date();
  const gates = await checkDispatchGates({
    tenantId: tenant.id, tripId: trip.id, serviceType: trip.serviceType, vehicle, equipment, driver, now,
  });
  if (!gates.ok) return fail(gates.message);

  // El relevo empieza ya: la ausencia o el horario se miran en este momento, y solo avisan.
  const availabilityNotice = trip.driverId !== driver.id ? await driverAvailabilityNotice(tenant.id, driver.id, now) : "";

  // Los choques se miran desde ahora (no desde la hora programada, que ya pasó) y por lo que queda del servicio.
  const elapsedSeconds = Math.max(0, Math.round((now.getTime() - trip.scheduledAt.getTime()) / 1000));
  const requested = { start: now, durationSeconds: Math.max(0, trip.expectedDuration - elapsedSeconds) };

  type Outcome =
    | { kind: "stale"; status: TripStatus | null }
    | { kind: "conflict"; reference: string; resource: string }
    | { kind: "unavailable"; names: string }
    | { kind: "maintenance"; codes: string }
    | { kind: "ok" };
  const outcome: Outcome = await db.$transaction(async (tx) => {
    // Mismo orden de bloqueo que la asignación (viaje -> vehículo -> equipo -> conductor).
    const locked = await tx.$queryRaw<{ status: TripStatus; driver_id: string | null; vehicle_id: string | null; equipment_id: string | null }[]>`
      SELECT status, driver_id, vehicle_id, equipment_id FROM trips WHERE id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const row = locked[0];
    // Otro cambio o el propio conductor avanzaron mientras tanto: no se pisa a ciegas.
    if (!row || row.status !== trip.status || row.driver_id !== trip.driverId || row.vehicle_id !== trip.vehicleId || row.equipment_id !== trip.equipmentId) {
      return { kind: "stale", status: row?.status ?? null };
    }
    const changed = await lockAndRecheckResources(tx, { tenantId: tenant.id, vehicle, equipment, driver, maintenanceExempt: gates.maintenanceExempt });
    if (changed) return changed;
    const conflict = await findResourceConflict(tx, {
      tenantId: tenant.id, tripId: trip.id, vehicle, equipment, driver, requested, now,
    });
    if (conflict) return { kind: "conflict", ...conflict };

    // El historial de asignaciones dice quién llevaba el viaje y hasta cuándo (lo usan las fotos tardías). Un viaje sin
    // fila previa (datos antiguos) la recibe ahora, fechada en su creación.
    // Las notas de asignación son del viaje, no del conductor que sale: pasan a la asignación nueva.
    const previous = await tx.tripAssignment.findFirst({ where: { tenantId: tenant.id, tripId: trip.id, active: true }, select: { notes: true } });
    const active = await tx.tripAssignment.updateMany({ where: { tenantId: tenant.id, tripId: trip.id, active: true }, data: { active: false } });
    if (active.count === 0 && trip.driverId && trip.vehicleId) {
      await tx.tripAssignment.create({
        data: {
          tenantId: tenant.id, tripId: trip.id, vehicleId: trip.vehicleId, equipmentId: trip.equipmentId, driverId: trip.driverId,
          scheduledAt: trip.scheduledAt, active: false, createdAt: trip.createdAt,
        },
      });
    }
    await tx.tripAssignment.create({
      data: {
        tenantId: tenant.id, tripId: trip.id, vehicleId: vehicle.id, equipmentId: equipment?.id ?? null, driverId: driver.id,
        assignedById: user.id, scheduledAt: trip.scheduledAt, createdAt: now, notes: previous?.notes ?? null,
      },
    });
    await tx.trip.update({ where: { id: trip.id }, data: { vehicleId: vehicle.id, equipmentId: equipment?.id ?? null, driverId: driver.id } });
    const changes = [
      trip.driverId !== driver.id ? `conductor ${trip.driver?.code ?? "sin asignar"} → ${driver.code}` : null,
      trip.vehicleId !== vehicle.id ? `vehículo ${trip.vehicle?.code ?? "sin asignar"} → ${vehicle.code}` : null,
      trip.equipmentId !== (equipment?.id ?? null) ? `equipo ${trip.equipment?.code ?? "sin equipo"} → ${equipment?.code ?? "sin equipo"}` : null,
    ].filter(Boolean);
    await tx.tripEvent.create({
      data: {
        tenantId: tenant.id, tripId: trip.id, actorId: user.id, fromStatus: trip.status, toStatus: trip.status,
        note: `${IN_ROUTE_REASSIGN_NOTE_PREFIX} ${changes.join("; ")}.`,
        reason,
        visibleToCustomer: false,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.reassign_in_route",
      entity: "Trip",
      entityId: trip.id,
      before: { status: trip.status, driverId: trip.driverId, vehicleId: trip.vehicleId, equipmentId: trip.equipmentId },
      after: { status: trip.status, driverId: driver.id, vehicleId: vehicle.id, equipmentId: equipment?.id ?? null, reason },
    }, tx);
    return { kind: "ok" };
  });

  if (outcome.kind === "stale") {
    return outcome.status && !IN_ROUTE_REASSIGNABLE_STATUSES.includes(outcome.status)
      ? wrongStatus(outcome.status)
      : fail("El viaje cambió mientras guardaba (avance del conductor u otro cambio). Recargue la página y repita.");
  }
  if (outcome.kind === "unavailable") return fail(`No disponible: ${outcome.names}. No se aplicaron cambios.`);
  if (outcome.kind === "maintenance") return fail(`Mantenimiento bloqueante abierto para ${outcome.codes}. Cierre la orden o registre una excepción aprobada.`);
  if (outcome.kind === "conflict") {
    return fail(
      `Conflicto de agenda: ${outcome.resource} ya está asignado al viaje ${outcome.reference}, a menos de ${ASSIGNMENT_CONFLICT_WINDOW_MS / 3_600_000} h o todavía sin terminar.`,
    );
  }

  // Solo cambia de manos el conductor: a quien lo pierde y a quien lo recibe. El cliente no ve un hito nuevo (ADR-072).
  if (trip.driverId !== driver.id) {
    if (trip.driverId) await mailDriverAboutTrip({ tenantId: tenant.id, tripId: trip.id, driverId: trip.driverId, event: "removed" });
    await mailDriverAboutTrip({ tenantId: tenant.id, tripId: trip.id, driverId: driver.id, event: "assigned" });
  }
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  return actionOk(`Cambio guardado: ${trip.reference} sigue en "${tripStatusLabel[trip.status]}".${gates.unverifiedNotice}${availabilityNotice}`);
}
