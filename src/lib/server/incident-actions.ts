"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { INCIDENT_FOLLOWUP_ROLES, incidentFollowUpLabel, incidentFollowUps } from "@/lib/domain/incident-followup";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { choice, requiredText } from "@/lib/server/form-schemas";

const schema = z.object({
  incidentId: z.string({ error: "Recargue la página." }).uuid("Recargue la página."),
  status: choice(["IN_PROGRESS", "RESOLVED"], "el estado"),
  note: requiredText("la nota interna", 5, 1000),
});

/** Marca una incidencia «En atención» o «Resuelta». La nota es interna: el cliente solo ve el estado. */
export async function followUpIncidentAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...INCIDENT_FOLLOWUP_ROLES]);
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { incidentId, status, note } = form.data;

  const db = getDb();
  const incident = await db.incident.findFirst({
    where: { id: incidentId, tenantId: tenant.id },
    select: { id: true, status: true, resolution: true },
  });
  if (!incident) return actionError("La incidencia no existe o no pertenece a esta empresa.");
  if (!incidentFollowUps(incident.status).includes(status)) {
    return actionError("La incidencia ya cambió de estado. Recargue la página.");
  }

  // El estado leído va en el WHERE: si otra persona la cambió entretanto, no se pisa su nota.
  const updated = await db.incident.updateMany({
    where: { id: incident.id, tenantId: tenant.id, status: incident.status },
    data: { status, resolution: note },
  });
  if (updated.count === 0) return actionError("La incidencia ya cambió de estado. Recargue la página.");

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: status === "RESOLVED" ? "incident.resolve" : "incident.attend",
    entity: "Incident",
    entityId: incident.id,
    before: { status: incident.status, note: incident.resolution },
    after: { status, note },
  });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(`Incidencia marcada como «${incidentFollowUpLabel[status]}».`);
}
