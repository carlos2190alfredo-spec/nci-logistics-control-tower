"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma";
import { parseForm } from "@/lib/catalog/form";
import { FIELD_LIMITS } from "@/lib/catalog/limits";
import { isDriverAuthorized } from "@/lib/domain/driver-authorizations";
import { CORRECTABLE_TRIP_STATUSES, CORRECTION_NOTE_PREFIX } from "@/lib/domain/trip-correction";
import { durationHoursValue, durationSecondsFromHours, TRIP_DURATION_ERROR } from "@/lib/domain/trip-duration";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requiredText } from "@/lib/server/form-schemas";
import { findResourceConflict } from "@/lib/server/resource-conflicts";
import { untouchedTripContainer } from "@/lib/server/trip-container";
import { tripStatusLabel } from "@/lib/ui/status";

const schema = z.object({
  tripId: z.string({ error: "Recargue la página." }).uuid("Recargue la página."),
  origin: requiredText("el origen", FIELD_LIMITS.trip.origin.min, FIELD_LIMITS.trip.origin.max),
  destination: requiredText("el destino", FIELD_LIMITS.trip.destination.min, FIELD_LIMITS.trip.destination.max),
  customerAccountId: z.string({ error: "Seleccione el cliente." }).uuid("Seleccione el cliente."),
  serviceTypeId: z.string({ error: "Seleccione el tipo de servicio." }).uuid("Seleccione el tipo de servicio."),
  durationHours: z.string().trim().optional(),
});

/** Los puntos de demostración llevan el texto del origen y del destino como etiqueta. */
function relabelRoutePoints(points: Prisma.JsonValue, labels: Map<string, string>): Prisma.InputJsonValue {
  if (!Array.isArray(points)) return [];
  return points.map((point) => {
    if (!point || typeof point !== "object" || Array.isArray(point)) return point;
    const next = typeof point.label === "string" ? labels.get(point.label) : undefined;
    return next === undefined ? point : { ...point, label: next };
  }) as Prisma.InputJsonValue;
}

/**
 * Corrige origen, destino, cliente, tipo de servicio y duración estimada antes de que el viaje salga. El cliente y el tipo de servicio
 * solo mientras no haya cobro, movimientos ni evidencia. No toca el estado ni los recursos asignados: si el servicio
 * nuevo no es compatible con ellos, se rechaza.
 */
export async function correctTripAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.trips.create");
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const input = form.data;
  const values = {
    origin: input.origin,
    destination: input.destination,
    customerAccountId: input.customerAccountId,
    serviceTypeId: input.serviceTypeId,
    durationHours: input.durationHours ?? "",
  };
  const reject = (message: string, field?: keyof typeof values) =>
    actionError(message, { ...(field ? { fieldErrors: { [field]: message } } : {}), values });

  const outcome = await getDb().$transaction(async (tx) => {
    // El viaje bloqueado: una asignación, una marca de cobro o un avance simultáneo esperan su turno.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM trips WHERE id = ${input.tripId}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    if (locked.length === 0) return { error: reject("El viaje no existe o no pertenece a esta empresa.") };
    const trip = await tx.trip.findFirst({
      where: { id: input.tripId, tenantId: tenant.id },
      include: {
        customerAccount: { select: { name: true } },
        serviceType: { select: { name: true } },
        serviceRequest: { select: { id: true, source: true } },
        vehicle: { select: { id: true, code: true } },
        equipment: { select: { id: true, code: true } },
        driver: { select: { id: true, code: true } },
        billingMark: { select: { id: true } },
        proof: { select: { id: true } },
        _count: { select: { financialEntries: true, documents: true, fileAttachments: true, incidents: true } },
      },
    });
    if (!trip) return { error: reject("El viaje no existe o no pertenece a esta empresa.") };
    if (!CORRECTABLE_TRIP_STATUSES.includes(trip.status)) {
      return { error: reject(`Ya no se puede corregir: el viaje está en "${tripStatusLabel[trip.status]}". Solo antes de salir al origen.`) };
    }

    const originChanged = input.origin !== trip.origin;
    const destinationChanged = input.destination !== trip.destination;
    const customerChanged = input.customerAccountId !== trip.customerAccountId;
    const serviceChanged = input.serviceTypeId !== trip.serviceTypeId;
    // Vacía o sin tocar: se conserva la guardada (el campo la muestra redondeada).
    let duration = trip.expectedDuration;
    if (input.durationHours && input.durationHours !== durationHoursValue(trip.expectedDuration)) {
      const seconds = durationSecondsFromHours(input.durationHours);
      if (seconds === null) return { error: reject(TRIP_DURATION_ERROR, "durationHours") };
      duration = seconds;
    }
    const durationChanged = duration !== trip.expectedDuration;
    if (!originChanged && !destinationChanged && !customerChanged && !serviceChanged && !durationChanged) {
      return { error: reject("No hay cambios que guardar.") };
    }

    if (customerChanged || serviceChanged) {
      const hasMoney = trip.billingMark !== null || trip._count.financialEntries > 0;
      const hasEvidence = trip.proof !== null || trip._count.documents > 0 || trip._count.fileAttachments > 0;
      if (hasMoney || hasEvidence) {
        return {
          error: reject(
            "Este viaje ya tiene cobro, movimientos o evidencia: el cliente y el tipo de servicio no se pueden cambiar.",
            customerChanged ? "customerAccountId" : "serviceTypeId",
          ),
        };
      }
    }

    let customerName = trip.customerAccount.name;
    if (customerChanged) {
      const field = "customerAccountId" as const;
      if (trip.serviceRequest?.source === "PORTAL") {
        return { error: reject("El cliente pidió este viaje desde su portal: no se puede pasar a otro. Cancélelo y cree uno nuevo.", field) };
      }
      const scope = { tenantId: tenant.id, tripId: trip.id };
      // Todo esto guarda el cliente actual: al cambiarlo quedaría a la vista del cliente equivocado.
      if (
        trip._count.incidents > 0 ||
        (await tx.container.count({ where: { ...scope, NOT: { AND: [untouchedTripContainer(trip.reference)] } } })) > 0 ||
        (await tx.hazmatShipment.count({ where: scope })) > 0
      ) {
        return { error: reject("El viaje ya tiene incidentes, contenedores o carga peligrosa registrados: no se puede cambiar de cliente.", field) };
      }
      if ((await tx.trackingLink.count({ where: { ...scope, revokedAt: null, expiresAt: { gt: new Date() } } })) > 0) {
        return { error: reject("Revoque primero los enlaces de seguimiento del viaje: el cliente anterior podría seguir viéndolo.", field) };
      }
      const customer = await tx.customerAccount.findFirst({
        where: { id: input.customerAccountId, tenantId: tenant.id, active: true },
        select: { name: true },
      });
      if (!customer) return { error: reject("Ese cliente no está disponible.", field) };
      customerName = customer.name;
    }

    // Mismo orden de bloqueo que la asignación (viaje -> vehículo -> equipo -> conductor).
    const { vehicle, equipment, driver } = trip;
    if (serviceChanged || durationChanged) {
      if (vehicle) await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${vehicle.id}::uuid FOR UPDATE`;
      if (equipment) await tx.$queryRaw`SELECT id FROM equipment WHERE id = ${equipment.id}::uuid FOR UPDATE`;
      if (driver) await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driver.id}::uuid FOR UPDATE`;
    }

    // Solo alargar puede crear un choque de agenda.
    if (duration > trip.expectedDuration) {
      const conflict = await findResourceConflict(tx, {
        tenantId: tenant.id,
        tripId: trip.id,
        vehicle,
        equipment,
        driver,
        requested: { start: trip.scheduledAt, durationSeconds: duration },
        now: new Date(),
      });
      if (conflict) {
        return {
          error: reject(
            `Conflicto de agenda: con esa duración, ${conflict.resource} choca con el viaje ${conflict.reference}.`,
            "durationHours",
          ),
        };
      }
    }

    let serviceName = trip.serviceType.name;
    if (serviceChanged) {
      const field = "serviceTypeId" as const;
      const service = await tx.serviceType.findFirst({
        where: { id: input.serviceTypeId, tenantId: tenant.id, active: true },
        select: { name: true, code: true, requiresEquipment: true },
      });
      if (!service) return { error: reject("Ese tipo de servicio no está disponible.", field) };
      serviceName = service.name;
      // Las mismas guardas de la asignación que dependen del servicio.
      if (service.requiresEquipment && (trip.vehicleId || trip.driverId) && !trip.equipmentId) {
        return { error: reject(`El servicio "${service.name}" necesita equipo y el viaje se asignó sin él. Asigne primero un equipo.`, field) };
      }
      if (trip.driverId) {
        const assigned = await tx.driver.findFirst({
          where: { id: trip.driverId, tenantId: tenant.id },
          select: { code: true, authorizations: true },
        });
        if (assigned && !isDriverAuthorized(assigned.authorizations, service.code)) {
          return { error: reject(`El conductor ${assigned.code} no está autorizado para "${service.name}". Cambie el conductor primero.`, field) };
        }
      }
    }

    const routeChanged = originChanged || destinationChanged;
    const next = {
      origin: input.origin,
      destination: input.destination,
      customerAccountId: input.customerAccountId,
      serviceTypeId: input.serviceTypeId,
    };
    await tx.trip.update({
      where: { id: trip.id },
      data: {
        ...next,
        ...(durationChanged ? { expectedDuration: duration } : {}),
        // La llegada estimada era para la ruta anterior: se borra en vez de dejarla vieja (ADR-058).
        ...(routeChanged ? { eta: null } : {}),
        ...(routeChanged && tenant.isDemo
          ? {
              routePoints: relabelRoutePoints(
                trip.routePoints,
                new Map([[trip.origin, input.origin], [trip.destination, input.destination]]),
              ),
            }
          : {}),
      },
    });
    // Lo calculado para la ruta anterior deja de valer.
    if (routeChanged) {
      await tx.tripRouteEstimate.updateMany({ where: { tenantId: tenant.id, tripId: trip.id }, data: { status: "STALE" } });
    }
    // El expediente de contenedor que nació con el viaje se corrige con él.
    if (routeChanged || customerChanged) {
      await tx.container.updateMany({
        where: { tenantId: tenant.id, tripId: trip.id, ...untouchedTripContainer(trip.reference) },
        data: { origin: next.origin, destination: next.destination, customerAccountId: next.customerAccountId },
      });
    }
    // La solicitud del portal queda como la escribió el cliente; la que anotó operaciones se corrige con el viaje.
    if (trip.serviceRequest && trip.serviceRequest.source !== "PORTAL") {
      await tx.serviceRequest.updateMany({ where: { id: trip.serviceRequest.id, tenantId: tenant.id }, data: next });
    }

    const changes = [
      originChanged ? { key: "origin", label: "origen", before: trip.origin, after: input.origin } : null,
      destinationChanged ? { key: "destination", label: "destino", before: trip.destination, after: input.destination } : null,
      customerChanged ? { key: "customer", label: "cliente", before: trip.customerAccount.name, after: customerName } : null,
      serviceChanged ? { key: "serviceType", label: "tipo de servicio", before: trip.serviceType.name, after: serviceName } : null,
      durationChanged
        ? { key: "durationHours", label: "duración estimada", before: durationHoursValue(trip.expectedDuration), after: durationHoursValue(duration) }
        : null,
    ].filter((change) => change !== null);
    await tx.tripEvent.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        actorId: user.id,
        fromStatus: trip.status,
        toStatus: trip.status,
        note: `${CORRECTION_NOTE_PREFIX}: ${changes.map((change) => change.label).join(", ")}.`,
        visibleToCustomer: false,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.correct",
      entity: "Trip",
      entityId: trip.id,
      before: Object.fromEntries(changes.map((change) => [change.key, change.before])),
      after: Object.fromEntries(changes.map((change) => [change.key, change.after])),
    }, tx);
    return { reference: trip.reference, etaCleared: routeChanged && trip.eta !== null };
  });

  if (outcome.error) return outcome.error;
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/driver`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  const etaNotice = outcome.etaCleared ? " Se quitó la hora de llegada porque cambió la ruta." : "";
  return actionOk(`${outcome.reference}: datos corregidos.${etaNotice}`);
}
