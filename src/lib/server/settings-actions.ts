"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { readEmailPrefs } from "@/lib/domain/party-mail";
import { readExpiryReminderPref } from "@/lib/domain/expiry-reminders";
import {
  actionError,
  actionOk,
  type ActionResult,
} from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { optionalText, requiredText } from "@/lib/server/form-schemas";
import { ImageCdrError, reencodeImage } from "@/lib/server/image-cdr";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { extensionForMime, uploadBuffer, UploadRejectedError, validateUploadedFile } from "@/lib/server/storage";
import { hasPlanFeature, planFeatureMessage } from "@/lib/server/plan-features";
import { isValidSupportMail } from "@/lib/server/support-mail-rules";

/** Correo al que llegan los avisos de operaciones y que el portal enseña como soporte (INT-11). */
export async function updateSupportMailAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  const raw = String(formData.get("supportMail") ?? "")
    .trim()
    .toLowerCase();
  if (!isValidSupportMail(raw)) {
    return actionError(
      "Escriba un correo válido de su empresa, por ejemplo operaciones@suempresa.com.",
      {
        fieldErrors: { supportMail: "Escriba un correo válido de su empresa." },
      },
    );
  }

  const db = getDb();
  const before = await db.tenantBranding.findUnique({
    where: { tenantId: tenant.id },
    select: { supportMail: true },
  });
  await db.$transaction(async (tx) => {
    await tx.tenantBranding.upsert({
      where: { tenantId: tenant.id },
      update: { supportMail: raw },
      create: { tenantId: tenant.id, wordmark: tenant.name, supportMail: raw },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.support_mail.update",
      entity: "TenantBranding",
      before: { supportMail: before?.supportMail ?? null },
      after: { supportMail: raw },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/settings`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk("Correo de soporte guardado.");
}

/** «Enviar correos a clientes» y «a conductores». Apagados hasta que la empresa los encienda. */
export async function updateEmailPrefsAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  if (!(await hasPlanFeature(tenant.id, "notifications"))) return actionError(planFeatureMessage("notifications"));
  const next = {
    emailCustomers: formData.get("emailCustomers") === "on",
    emailDrivers: formData.get("emailDrivers") === "on",
  };

  await getDb().$transaction(async (tx) => {
    const current = await tx.tenantSettings.findUnique({
      where: { tenantId: tenant.id },
      select: { notificationPrefs: true },
    });
    const stored = current?.notificationPrefs;
    // Se conservan las demás preferencias que ya hubiera en el mismo campo.
    const notificationPrefs = { ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}), ...next };
    await tx.tenantSettings.upsert({
      where: { tenantId: tenant.id },
      update: { notificationPrefs },
      create: { tenantId: tenant.id, notificationPrefs },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.email_prefs.update",
      entity: "TenantSettings",
      before: readEmailPrefs(stored),
      after: next,
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/settings`);
  return actionOk("Preferencias de correo guardadas.");
}

/** Recordatorios por correo de vencimientos al equipo de la empresa. Apagados hasta que ella los encienda. */
export async function updateExpiryRemindersAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  if (!(await hasPlanFeature(tenant.id, "notifications"))) return actionError(planFeatureMessage("notifications"));
  const enabled = formData.get("emailExpiryReminders") === "on";

  await getDb().$transaction(async (tx) => {
    const current = await tx.tenantSettings.findUnique({ where: { tenantId: tenant.id }, select: { notificationPrefs: true } });
    const stored = current?.notificationPrefs;
    const notificationPrefs = {
      ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}),
      emailExpiryReminders: enabled,
    };
    await tx.tenantSettings.upsert({
      where: { tenantId: tenant.id },
      update: { notificationPrefs },
      create: { tenantId: tenant.id, notificationPrefs },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.expiry_reminders.update",
      entity: "TenantSettings",
      before: { emailExpiryReminders: readExpiryReminderPref(stored) },
      after: { emailExpiryReminders: enabled },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/settings`);
  return actionOk(enabled ? "Recordatorios de vencimientos encendidos." : "Recordatorios de vencimientos apagados.");
}

function hexColor(label: string) {
  return z
    .string({ error: `Elija ${label}.` })
    .trim()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, `Escriba ${label} como #1a2b3c.`);
}

const brandingSchema = z.object({
  wordmark: requiredText("el nombre visible", 2, 60),
  primary: hexColor("el color principal"),
  footerText: requiredText("el pie de página", 2, 200),
});

/** Nombre visible, color principal y pie de página que ven los clientes de la empresa en su portal y en los PDF. */
export async function updateBrandingAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  if (!(await hasPlanFeature(tenant.id, "branding"))) return actionError(planFeatureMessage("branding"));
  const parsed = parseForm(brandingSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors });

  await getDb().$transaction(async (tx) => {
    const before = await tx.tenantBranding.findUnique({
      where: { tenantId: tenant.id },
      select: { wordmark: true, primary: true, footerText: true },
    });
    await tx.tenantBranding.upsert({
      where: { tenantId: tenant.id },
      update: parsed.data,
      create: { tenantId: tenant.id, ...parsed.data },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.branding.update",
      entity: "TenantBranding",
      // Sin fila previa no hay «antes»: Prisma no admite `null` suelto en una columna JSON.
      before: before ?? undefined,
      after: parsed.data,
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/settings`);
  revalidatePath(`/t/${tenantSlug}/portal`);
  return actionOk("Marca guardada.");
}

/** El logotipo se ve en un cuadro pequeño: no hace falta guardar más. */
const LOGO_MAX_SIDE_PX = 512;
const LOGO_TYPES_MESSAGE = "Elija una imagen PNG o JPG.";

/**
 * Guarda el logotipo de la empresa (ADR-086). Solo se almacena la salida de la reconstrucción de imágenes (ADR-054): si
 * no se puede reconstruir, no se guarda nada y por tanto no se puede servir.
 */
export async function uploadTenantLogoAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  if (!(await hasPlanFeature(tenant.id, "branding"))) return actionError(planFeatureMessage("branding"));
  const file = formData.get("logo");
  if (!(file instanceof File) || (file.type !== "image/png" && file.type !== "image/jpeg")) {
    return actionError(LOGO_TYPES_MESSAGE, { fieldErrors: { logo: LOGO_TYPES_MESSAGE } });
  }
  const rate = await enforceRateLimit({ scope: "tenant.logo", key: `${tenant.id}:${user.id}`, limit: 10, windowSeconds: 60 });
  if (!rate.allowed) return actionError(errorMessages[ErrorCodes.RATE_LIMITED]);

  let logo;
  try {
    const checked = await validateUploadedFile(file);
    logo = await reencodeImage(checked.buffer, checked.mimeType, LOGO_MAX_SIDE_PX);
  } catch (error) {
    if (error instanceof UploadRejectedError) return actionError(error.message, { fieldErrors: { logo: error.message } });
    if (error instanceof ImageCdrError) return actionError("No se pudo procesar la imagen. Pruebe con otro archivo PNG o JPG.");
    throw error;
  }

  // La ruta la construye el servidor. El nombre es nuevo cada vez: no se sobrescribe un objeto en uso.
  const objectKey = `tenants/${tenant.slug}/branding/logo-${randomUUID()}${extensionForMime(logo.mimeType)}`;
  await uploadBuffer({ objectKey, body: logo.buffer, contentType: logo.mimeType });
  const data = { logoKey: objectKey, logoMime: logo.mimeType, logoUpdatedAt: new Date() };

  await getDb().$transaction(async (tx) => {
    await tx.tenantBranding.upsert({
      where: { tenantId: tenant.id },
      update: data,
      create: { tenantId: tenant.id, wordmark: tenant.name, ...data },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.logo.update",
      entity: "TenantBranding",
      after: { mimeType: logo.mimeType, sizeBytes: logo.buffer.length },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk("Logotipo guardado.");
}

export async function removeTenantLogoAction(
  tenantSlug: string,
  _previous: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");

  await getDb().$transaction(async (tx) => {
    const removed = await tx.tenantBranding.updateMany({
      where: { tenantId: tenant.id, logoKey: { not: null } },
      data: { logoKey: null, logoMime: null, logoUpdatedAt: null },
    });
    if (removed.count === 0) return;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.logo.remove",
      entity: "TenantBranding",
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk("Logotipo quitado. Se muestran las iniciales.");
}

const companySchema = z.object({
  legalName: requiredText("la razón social", 2, 200),
  taxId: optionalText("el RUC", 50),
  phone: optionalText("el teléfono", 40),
  address: optionalText("la dirección", 200),
});

/**
 * Datos de la empresa que encabezan el comprobante de entrega. No dependen del plan: el comprobante tampoco.
 * El teléfono y la dirección viven junto a la marca; si no había ficha de marca, se crea con el nombre de la empresa.
 */
export async function updateCompanyDataAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  const parsed = parseForm(companySchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const { legalName } = parsed.data;
  const taxId = parsed.data.taxId ?? null;
  const contact = { phone: parsed.data.phone ?? null, address: parsed.data.address ?? null };

  await getDb().$transaction(async (tx) => {
    const current = await tx.tenant.findUniqueOrThrow({
      where: { id: tenant.id },
      select: { legalName: true, taxId: true, branding: { select: { phone: true, address: true } } },
    });
    await tx.tenant.update({ where: { id: tenant.id }, data: { legalName, taxId } });
    await tx.tenantBranding.upsert({
      where: { tenantId: tenant.id },
      update: contact,
      create: { tenantId: tenant.id, wordmark: tenant.name, ...contact },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tenant.company_data.update",
      entity: "Tenant",
      entityId: tenant.id,
      before: {
        legalName: current.legalName,
        taxId: current.taxId,
        phone: current.branding?.phone ?? null,
        address: current.branding?.address ?? null,
      },
      after: { legalName, taxId, ...contact },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/settings`);
  return actionOk("Datos de la empresa guardados.");
}
