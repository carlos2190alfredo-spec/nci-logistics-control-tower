"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { optionalText, requiredEmail, requiredText } from "@/lib/server/form-schemas";

/**
 * Personas de contacto de un cliente (además del contacto principal de su ficha). No dan acceso al portal ni reciben
 * correos. El cliente y el contacto se buscan siempre dentro de la empresa.
 */
const schema = z.object({
  name: requiredText("el nombre", 2, 120),
  email: requiredEmail("el correo", 200),
  phone: optionalText("el teléfono", 40),
});

const NOT_FOUND = "El contacto no existe en su empresa. Recargue la página.";

export async function createCustomerContactAction(
  tenantSlug: string,
  customerId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.catalogs.manage");
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { name, email, phone } = form.data;

  const db = getDb();
  const customer = await db.customerAccount.findFirst({
    where: { id: toRecordId(customerId), tenantId: tenant.id },
    select: { id: true },
  });
  if (!customer) return actionError("El cliente no existe en su empresa.");

  await db.$transaction(async (tx) => {
    const contact = await tx.customerContact.create({
      data: { tenantId: tenant.id, customerAccountId: customer.id, name, email, phone: phone ?? null },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "customer_contact.create",
      entity: "CustomerContact",
      entityId: contact.id,
      after: { customerAccountId: customer.id, name, email, phone: phone ?? null },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/customers/${customer.id}`);
  return actionOk("Contacto agregado.");
}

export async function updateCustomerContactAction(
  tenantSlug: string,
  contactId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.catalogs.manage");
  const form = parseForm(schema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { name, email, phone } = form.data;

  const db = getDb();
  const contact = await db.customerContact.findFirst({ where: { id: toRecordId(contactId), tenantId: tenant.id } });
  if (!contact) return actionError(NOT_FOUND);

  await db.$transaction(async (tx) => {
    await tx.customerContact.updateMany({
      where: { id: contact.id, tenantId: tenant.id },
      data: { name, email, phone: phone ?? null },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "customer_contact.update",
      entity: "CustomerContact",
      entityId: contact.id,
      before: { name: contact.name, email: contact.email, phone: contact.phone },
      after: { name, email, phone: phone ?? null },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/customers/${contact.customerAccountId}`);
  return actionOk("Contacto guardado.");
}

export async function deleteCustomerContactAction(
  tenantSlug: string,
  contactId: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.catalogs.manage");
  const db = getDb();
  const contact = await db.customerContact.findFirst({ where: { id: toRecordId(contactId), tenantId: tenant.id } });
  if (!contact) return actionError(NOT_FOUND);

  const removed = await db.$transaction(async (tx) => {
    const result = await tx.customerContact.deleteMany({ where: { id: contact.id, tenantId: tenant.id } });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "customer_contact.delete",
      entity: "CustomerContact",
      entityId: contact.id,
      before: { customerAccountId: contact.customerAccountId, name: contact.name, email: contact.email, phone: contact.phone },
    }, tx);
    return true;
  });
  if (!removed) return actionError(NOT_FOUND);

  revalidatePath(`/t/${tenantSlug}/customers/${contact.customerAccountId}`);
  return actionOk("Contacto eliminado.");
}
