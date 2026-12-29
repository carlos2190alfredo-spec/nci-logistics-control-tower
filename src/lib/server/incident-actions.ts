"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import {
  INCIDENT_PRIORITIES,
  toIncidentCategory,
  incidentFollowUpLabel,
  incidentDueAt,
  incidentFollowUps,
  isCustomerMessagePending,
  isIncidentFinished,
  PENDING_CUSTOMER_MESSAGE_WHERE,
} from "@/lib/domain/incident-followup";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { parseTenantLocal, toTenantLocalInput } from "@/lib/datetime";
import { getDb } from "@/lib/server/db";
import { choice, optionalText, requiredText } from "@/lib/server/form-schemas";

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
      data: { status, resolution: note, ...(status === "RESOLVED" ? { resolvedAt: new Date() } : {}) },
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

const detailsSchema = messageSchema.extend({
  category: z.string().max(64).optional(),
  priority: z.enum(INCIDENT_PRIORITIES, { error: "Seleccione la gravedad." }).optional(),
  rootCause: optionalText("la causa raíz", 1000),
  correctiveAction: optionalText("las medidas correctivas", 1000),
  dueAt: z.string().optional(),
});

/**
 * Corrige tipo y gravedad (ADR-087) y guarda causa raíz, medidas correctivas y fecha límite. Lo demás es interno; el
 * tipo sí lo ve el cliente cuando la incidencia es visible en su portal.
 */
export async function updateIncidentDetailsAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.incidents.followUp");
  const form = parseForm(detailsSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const incident = await db.incident.findFirst({
    where: { id: parsed.incidentId, tenantId: tenant.id },
    select: { id: true, status: true, category: true, priority: true, createdAt: true, dueAt: true, rootCause: true, correctiveAction: true },
  });
  if (!incident) return actionError("La incidencia no existe o no pertenece a esta empresa.");

  // Un tipo anterior a la lista se conserva mientras no se cambie.
  const category = parsed.category && parsed.category !== incident.category ? parsed.category : undefined;
  if (category && toIncidentCategory(category) !== category) {
    return actionError("Ese tipo no está en la lista.", { fieldErrors: { category: "Elija un tipo de la lista." } });
  }
  const priority = parsed.priority && parsed.priority !== incident.priority ? parsed.priority : undefined;

  // La fecha límite de una incidencia terminada ya no se toca: cambiaría si se cumplió el plazo. Por lo mismo, si se
  // corrige su gravedad se deja escrita la que tenía.
  let dueAt = incident.dueAt;
  if (isIncidentFinished(incident.status)) {
    if (priority) dueAt = incidentDueAt(incident);
  } else {
    if (!parsed.dueAt) {
      dueAt = null;
    } else if (parsed.dueAt !== toTenantLocalInput(incidentDueAt(incident))) {
      // Si no la cambiaron no se guarda nada: la que sale de la prioridad sigue calculándose.
      dueAt = parseTenantLocal(parsed.dueAt);
      if (!dueAt || dueAt < incident.createdAt) {
        return actionError("La fecha límite no es válida.", { fieldErrors: { dueAt: "Escriba una fecha posterior al reporte." } });
      }
    }
  }

  const before = {
    rootCause: incident.rootCause,
    correctiveAction: incident.correctiveAction,
    dueAt: incident.dueAt,
    ...(category ? { category: incident.category } : {}),
    ...(priority ? { priority: incident.priority } : {}),
  };
  const data = {
    rootCause: parsed.rootCause ?? null,
    correctiveAction: parsed.correctiveAction ?? null,
    dueAt,
    ...(category ? { category } : {}),
    ...(priority ? { priority } : {}),
  };
  const sameText = data.rootCause === before.rootCause && data.correctiveAction === before.correctiveAction;
  if (!category && !priority && sameText && data.dueAt?.getTime() === before.dueAt?.getTime()) {
    return actionOk("No había cambios.");
  }

  const updated = await db.$transaction(async (tx) => {
    const result = await tx.incident.updateMany({
      where: { id: incident.id, tenantId: tenant.id, status: incident.status },
      data,
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "incident.details.update",
      entity: "Incident",
      entityId: incident.id,
      before,
      after: data,
    }, tx);
    return true;
  });
  if (!updated) return actionError("La incidencia ya cambió de estado. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk("Incidencia actualizada.");
}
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
