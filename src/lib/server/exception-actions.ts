"use server";

import { toRecordId } from "@/lib/ids";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { choice, optionalText, requiredText } from "@/lib/server/form-schemas";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ComplianceExceptionGate } from "@/generated/prisma";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requireModuleEnabled } from "@/lib/server/modules";
import { parseTenantLocal } from "@/lib/datetime";
import { hasPermission } from "@/lib/domain/tenant-permissions";

const SCOPES = ["TRIP", "ASSET"] as const;

const createSchema = z.object({
  gate: z.enum(ComplianceExceptionGate, { error: "Seleccione el bloqueo." }),
  scope: choice(SCOPES, "el alcance"),
  targetKey: requiredText("el objetivo", 1, 120),
  justification: requiredText("la justificación", 4, 1000),
  evidenceRef: optionalText("la referencia de evidencia", 200),
  // Hora de pared de Panamá. Un valor ilegible se rechaza: guardarlo vacío dejaría la excepción sin vencimiento.
  expiresAt: z.string().refine((value) => parseTenantLocal(value) !== null, "Fecha de vencimiento no válida.").optional(),
});

export async function approveComplianceExceptionAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.exceptions.approve");
  // La pantalla es del módulo Cumplimiento: apagado, sus acciones tampoco existen (AUTZ-07).
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.exceptions.approve")) {
    return actionError("Su rol no puede aprobar excepciones.");
  }
  const form = parseForm(createSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  await getDb().$transaction(async (tx) => {
    const created = await tx.complianceException.create({
      data: {
        tenantId: tenant.id,
        gate: parsed.gate,
        scope: parsed.scope,
        targetKey: parsed.targetKey,
        justification: parsed.justification,
        evidenceRef: parsed.evidenceRef ?? null,
        expiresAt: parsed.expiresAt ? parseTenantLocal(parsed.expiresAt) : null,
        approverId: user.id,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "compliance.exception.approve",
      entity: "ComplianceException",
      entityId: created.id,
      after: {
        gate: parsed.gate,
        scope: parsed.scope,
        targetKey: parsed.targetKey,
        expiresAt: parsed.expiresAt ?? null,
      },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/compliance`);
  return actionOk("Excepción aprobada.");
}

const revokeSchema = z.object({ exceptionId: z.string().uuid() });

export async function revokeComplianceExceptionAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.exceptions.approve");
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.exceptions.approve")) {
    redirect(`/t/${tenantSlug}/compliance`);
  }
  const { exceptionId } = revokeSchema.parse({ exceptionId: toRecordId(formData.get("exceptionId")) });

  const existing = await getDb().complianceException.findFirst({
    where: { id: exceptionId, tenantId: tenant.id },
    select: { id: true, revokedAt: true },
  });
  if (!existing) return actionError("La excepción no existe en su empresa.");
  if (existing.revokedAt) redirect(`/t/${tenantSlug}/compliance`);

  await getDb().$transaction(async (tx) => {
    await tx.complianceException.update({
      where: { id: exceptionId },
      data: { revokedAt: new Date(), revokedById: user.id },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "compliance.exception.revoke",
      entity: "ComplianceException",
      entityId: exceptionId,
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/compliance`);
  redirect(`/t/${tenantSlug}/compliance`);
}
