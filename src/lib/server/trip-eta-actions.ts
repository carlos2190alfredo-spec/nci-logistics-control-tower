"use server";

import { toRecordId } from "@/lib/ids";
import { revalidatePath } from "next/cache";
import { isInPast, parseTenantLocal } from "@/lib/datetime";
import { ETA_EDITABLE_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { tripStatusLabel } from "@/lib/ui/status";

/**
 * Hora estimada de llegada escrita por operaciones (ADR-058). El sistema no la calcula: un viaje nace
 * sin ETA y un campo vacío la quita. La ven el cliente en el portal y en el enlace de seguimiento.
 * Mismos roles que la asignación de recursos.
 */
export async function setTripEtaAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, ["DISPATCHER", "TENANT_OWNER", "OPERATIONS_MANAGER"]);
  const tripId = toRecordId(formData.get("tripId"));
  const raw = String(formData.get("eta") ?? "").trim();
  if (!tripId) return actionError("El viaje no existe o no pertenece a esta empresa.");

  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId: tenant.id },
    select: { id: true, reference: true, status: true, scheduledAt: true, eta: true },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");
  if (!ETA_EDITABLE_TRIP_STATUSES.includes(trip.status)) {
    return actionError(`El viaje ya no admite hora de llegada: está en "${tripStatusLabel[trip.status]}".`);
  }

  const eta = raw ? parseTenantLocal(raw) : null;
  if (raw && !eta) return actionError("La hora estimada de llegada no es válida.");
  if (eta && isInPast(eta)) return actionError("La hora estimada de llegada ya pasó. Indique una hora futura.");
  if (eta && eta < trip.scheduledAt) return actionError("La llegada no puede ser anterior a la hora programada del viaje.");

  // Bloqueo optimista: si el viaje avanzó a un estado sin ETA desde la lectura, no se escribe nada.
  const saved = await db.$transaction(async (tx) => {
    const result = await tx.trip.updateMany({
      where: { id: trip.id, tenantId: tenant.id, status: { in: [...ETA_EDITABLE_TRIP_STATUSES] } },
      data: { eta },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.eta.update",
      entity: "Trip",
      entityId: trip.id,
      before: { eta: trip.eta },
      after: { eta },
    }, tx);
    return true;
  });
  if (!saved) return actionError("El viaje cambió de estado mientras trabajaba. No se aplicaron cambios.");

  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(eta ? `${trip.reference}: hora de llegada guardada.` : `${trip.reference}: hora de llegada retirada.`);
}
