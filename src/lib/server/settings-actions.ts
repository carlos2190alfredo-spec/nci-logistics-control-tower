"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import {
  actionError,
  actionOk,
  type ActionResult,
} from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requiredText } from "@/lib/server/form-schemas";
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

function hexColor(label: string) {
  return z
    .string({ error: `Elija ${label}.` })
    .trim()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, `Escriba ${label} como #1a2b3c.`);
}

const brandingSchema = z.object({
  wordmark: requiredText("el nombre visible", 2, 60),
  primary: hexColor("el color primario"),
  secondary: hexColor("el color secundario"),
  accent: hexColor("el color de acento"),
  footerText: requiredText("el pie de página", 2, 200),
});

/** Nombre visible, colores y pie de página que ven los clientes de la empresa en su portal y en los PDF. */
export async function updateBrandingAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  const parsed = parseForm(brandingSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors });

  await getDb().$transaction(async (tx) => {
    const before = await tx.tenantBranding.findUnique({
      where: { tenantId: tenant.id },
      select: { wordmark: true, primary: true, secondary: true, accent: true, footerText: true },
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
