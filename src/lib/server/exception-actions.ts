"use server";

import { isUuid, toRecordId } from "@/lib/ids";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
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

const ASSET_KEY = /^(VEHICULO|EQUIPO|CONDUCTOR):(.+)$/;

/**
 * El objetivo se elige de una lista; aquí se comprueba que existe en la empresa y se guarda como lo busca el despacho
 * (ADR-087). Un objetivo escrito a mano no cubría nada y nadie lo sabía.
 */
async function resolveTarget(tenantId: string, gate: ComplianceExceptionGate, scope: (typeof SCOPES)[number], written: string) {
  const db = getDb();
  if (scope === "TRIP") {
    const trip = isUuid(written)
      ? await db.trip.findFirst({ where: { id: written, tenantId, status: { notIn: [...TERMINAL_TRIP_STATUSES] } }, select: { id: true } })
      : null;
    return trip ? { key: trip.id } : { error: "Elija un viaje de la lista." };
  }
  const [, kind, code] = ASSET_KEY.exec(written) ?? [];
  if (kind === "CONDUCTOR" && gate === ComplianceExceptionGate.MAINTENANCE) return { error: "El mantenimiento solo bloquea vehículos y equipos." };
  const query = { where: { tenantId, code }, select: { code: true } };
  const found =
    kind === "VEHICULO"
      ? await db.vehicle.findFirst(query)
      : kind === "EQUIPO"
        ? await db.equipment.findFirst(query)
        : kind === "CONDUCTOR"
          ? await db.driver.findFirst(query)
          : null;
  return found ? { key: `${kind}:${found.code}` } : { error: "Elija un activo de la lista." };
}

const createSchema = z.object({
  gate: z.enum(ComplianceExceptionGate, { error: "Seleccione el bloqueo." }),
  scope: choice(SCOPES, "el alcance"),
  targetKey: z.string({ error: "Elija el activo o el viaje." }).min(1).max(120),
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
  const target = await resolveTarget(tenant.id, parsed.gate, parsed.scope, parsed.targetKey);
  if (!target.key) return actionError(target.error!, { fieldErrors: { targetKey: target.error! } });
  const targetKey = target.key;

  await getDb().$transaction(async (tx) => {
    const created = await tx.complianceException.create({
      data: {
        tenantId: tenant.id,
        gate: parsed.gate,
        scope: parsed.scope,
        targetKey,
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
        targetKey,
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
