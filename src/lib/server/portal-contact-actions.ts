"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireCustomerMembership } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { optionalText, requiredEmail, requiredText } from "@/lib/server/form-schemas";
import { hasPlanFeature, planFeatureMessage } from "@/lib/server/plan-features";

/**
 * El cliente gestiona desde su portal las personas de contacto de SU cuenta. La empresa y la cuenta salen de la sesión;
 * toda consulta filtra por las dos, así que un identificador de otra cuenta simplemente no existe.
 */
const schema = z.object({
  name: requiredText("el nombre", 2, 120),
  email: requiredEmail("el correo", 200),
  phone: optionalText("el teléfono", 40),
});

/** Tope por cuenta: son personas a quienes llamar, no una lista de distribución. */
const MAX_CONTACTS = 50;
const NOT_FOUND = "Ese contacto no existe en su cuenta. Recargue la página.";

async function ownAccount(tenantSlug: string) {
  const { user, tenant, customerAccount } = await requireCustomerMembership(tenantSlug, ["CUSTOMER_ADMIN"]);
  const own = { tenantId: tenant.id, customerAccountId: customerAccount.id };
  return { user, tenant, own, enabled: await hasPlanFeature(tenant.id, "portal") };
}

function revalidate(tenantSlug: string, customerAccountId: string) {
  revalidatePath(`/t/${tenantSlug}/portal`);
  revalidatePath(`/t/${tenantSlug}/customers/${customerAccountId}`);
}

export async function createPortalContactAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, own, enabled } = await ownAccount(tenantSlug);
  if (!enabled) return actionError(planFeatureMessage("portal"));
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { name, email, phone } = form.data;

  const db = getDb();
  if ((await db.customerContact.count({ where: own })) >= MAX_CONTACTS) {
    return actionError(`Ya tiene ${MAX_CONTACTS} contactos. Elimine uno antes de agregar otro.`);
  }
  await db.$transaction(async (tx) => {
    const contact = await tx.customerContact.create({ data: { ...own, name, email, phone: phone ?? null } });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: "CUSTOMER_ADMIN",
      action: "customer_contact.create",
      entity: "CustomerContact",
      entityId: contact.id,
      after: { customerAccountId: own.customerAccountId, name, email, phone: phone ?? null },
    }, tx);
  });

  revalidate(tenantSlug, own.customerAccountId);
  return actionOk("Contacto agregado.");
}

export async function updatePortalContactAction(
  tenantSlug: string,
  contactId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, own, enabled } = await ownAccount(tenantSlug);
  if (!enabled) return actionError(planFeatureMessage("portal"));
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { name, email, phone } = form.data;

  const db = getDb();
  const contact = await db.customerContact.findFirst({ where: { id: toRecordId(contactId), ...own } });
  if (!contact) return actionError(NOT_FOUND);

  await db.$transaction(async (tx) => {
    await tx.customerContact.updateMany({ where: { id: contact.id, ...own }, data: { name, email, phone: phone ?? null } });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: "CUSTOMER_ADMIN",
      action: "customer_contact.update",
      entity: "CustomerContact",
      entityId: contact.id,
      before: { name: contact.name, email: contact.email, phone: contact.phone },
      after: { name, email, phone: phone ?? null },
    }, tx);
  });

  revalidate(tenantSlug, own.customerAccountId);
  return actionOk("Contacto guardado.");
}

export async function deletePortalContactAction(
  tenantSlug: string,
  contactId: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, own, enabled } = await ownAccount(tenantSlug);
  if (!enabled) return actionError(planFeatureMessage("portal"));
  const db = getDb();
  const contact = await db.customerContact.findFirst({ where: { id: toRecordId(contactId), ...own } });
  if (!contact) return actionError(NOT_FOUND);

  await db.$transaction(async (tx) => {
    const result = await tx.customerContact.deleteMany({ where: { id: contact.id, ...own } });
    if (result.count === 0) return;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: "CUSTOMER_ADMIN",
      action: "customer_contact.delete",
      entity: "CustomerContact",
      entityId: contact.id,
      before: { customerAccountId: own.customerAccountId, name: contact.name, email: contact.email, phone: contact.phone },
    }, tx);
  });

  revalidate(tenantSlug, own.customerAccountId);
  return actionOk("Contacto eliminado.");
}
