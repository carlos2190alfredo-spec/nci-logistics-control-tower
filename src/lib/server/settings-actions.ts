"use server";

import { revalidatePath } from "next/cache";
import {
  actionError,
  actionOk,
  type ActionResult,
} from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { isValidSupportMail } from "@/lib/server/support-mail-rules";

/** Correo al que llegan los avisos de operaciones y que el portal enseña como soporte (INT-11). */
export async function updateSupportMailAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER",
    "TENANT_ADMIN",
  ]);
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
