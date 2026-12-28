"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import {
  incidentFollowUpLabel,
  incidentFollowUps,
  isCustomerMessagePending,
  PENDING_CUSTOMER_MESSAGE_WHERE,
} from "@/lib/domain/incident-followup";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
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
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.incidents.followUp");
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
  const updated = await db.$transaction(async (tx) => {
    const result = await tx.incident.updateMany({
      where: { id: incident.id, tenantId: tenant.id, status: incident.status },
      data: { status, resolution: note },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: status === "RESOLVED" ? "incident.resolve" : "incident.attend",
      entity: "Incident",
      entityId: incident.id,
      before: { status: incident.status, note: incident.resolution },
      after: { status, note },
    }, tx);
    return true;
  });
  if (!updated) return actionError("La incidencia ya cambió de estado. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(`Incidencia marcada como «${incidentFollowUpLabel[status]}».`);
}

const messageSchema = z.object({ incidentId: z.string({ error: "Recargue la página." }).uuid("Recargue la página.") });
const approveMessageSchema = messageSchema.extend({ message: requiredText("el mensaje para el cliente", 1, 500) });

const ALREADY_REVIEWED = "Ese mensaje ya fue revisado. Recargue la página.";

type ReviewAccess = Awaited<ReturnType<typeof requireTenantPermission>>;

/** Publica (tal cual o corregido) o, sin texto, descarta el mensaje pendiente de una incidencia de la empresa. */
async function reviewCustomerMessage(access: ReviewAccess, tenantSlug: string, incidentId: string, message: string | null) {
  const { user, tenant, membership } = access;
  const db = getDb();
  const incident = await db.incident.findFirst({
    where: { id: incidentId, tenantId: tenant.id },
    select: { id: true, customerMessage: true, visibleToCustomer: true },
  });
  if (!incident) return actionError("La incidencia no existe o no pertenece a esta empresa.");
  if (!isCustomerMessagePending(incident)) return actionError(ALREADY_REVIEWED);

  const publish = message !== null;
  // La condición de «pendiente» va en el WHERE: de dos revisiones a la vez solo entra una.
  const updated = await db.$transaction(async (tx) => {
    const result = await tx.incident.updateMany({
      where: { id: incident.id, tenantId: tenant.id, ...PENDING_CUSTOMER_MESSAGE_WHERE },
      data: publish ? { customerMessage: message, visibleToCustomer: true } : { customerMessage: null },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: publish ? "incident.message.approve" : "incident.message.discard",
      entity: "Incident",
      entityId: incident.id,
      before: { customerMessage: incident.customerMessage, visibleToCustomer: false },
      after: { customerMessage: message, visibleToCustomer: publish },
    }, tx);
    return true;
  });
  if (!updated) return actionError(ALREADY_REVIEWED);

  revalidatePath(`/t/${tenantSlug}`, "layout");
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk(publish ? "Mensaje publicado: el cliente ya lo ve." : "Mensaje descartado: el cliente no lo verá.");
}

export async function approveCustomerMessageAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const access = await requireTenantPermission(tenantSlug, "tenant.incidents.reviewMessage");
  const form = parseForm(approveMessageSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  return reviewCustomerMessage(access, tenantSlug, form.data.incidentId, form.data.message);
}

export async function discardCustomerMessageAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const access = await requireTenantPermission(tenantSlug, "tenant.incidents.reviewMessage");
  const form = parseForm(messageSchema, formData);
  if (!form.ok) return actionError(form.message);
  return reviewCustomerMessage(access, tenantSlug, form.data.incidentId, null);
}
