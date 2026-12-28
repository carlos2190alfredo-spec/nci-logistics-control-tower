"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { RULE_ENTITY_TYPES } from "@/lib/compliance/rules";
import { tenantLocalDate } from "@/lib/datetime";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { choice, optionalText, requiredText } from "@/lib/server/form-schemas";
import { requireModuleEnabled } from "@/lib/server/modules";

/** Reglas de documentos de la empresa (ADR-086): crear, editar y desactivar. No se borran. */

const SEVERITIES = ["INFO", "BAJA", "MEDIA", "ALTA", "CRITICA"] as const;

/** El enlace se pinta como `href`: solo direcciones web. */
function isWebUrl(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

const day = (label: string) =>
  z.string().refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)), `Revise ${label}: la fecha no es válida.`);

const ruleSchema = z.object({
  name: requiredText("el nombre de la regla", 3, 160),
  authority: optionalText("la autoridad", 120),
  sourceUrl: optionalText("el enlace a la fuente", 500).refine(
    (value) => value === undefined || isWebUrl(value),
    "El enlace a la fuente debe empezar con https:// o http://.",
  ),
  verifiedAt: day("la fecha de verificación")
    .refine((value) => value <= tenantLocalDate(new Date()), "La fecha de verificación no puede ser futura.")
    .optional(),
  effectiveFrom: day("la fecha de vigencia").optional(),
  entityType: choice(RULE_ENTITY_TYPES, "a qué aplica"),
  documentType: requiredText("el tipo de documento exigido", 2, 80),
  severity: z.enum(SEVERITIES).default("MEDIA"),
  blocks: z.boolean().default(false),
  notes: optionalText("las notas", 1000),
});

function ruleData(input: z.output<typeof ruleSchema>) {
  const date = (value?: string) => (value ? new Date(value) : null);
  return {
    name: input.name,
    authority: input.authority ?? null,
    sourceUrl: input.sourceUrl ?? null,
    verifiedAt: date(input.verifiedAt),
    effectiveFrom: date(input.effectiveFrom),
    entityType: input.entityType,
    documentType: input.documentType,
    severity: input.severity,
    blocks: input.blocks,
    notes: input.notes ?? null,
  };
}

function refresh(tenantSlug: string) {
  revalidatePath(`/t/${tenantSlug}/compliance`);
  revalidatePath(`/t/${tenantSlug}/compliance/rules`);
}

export async function createComplianceRuleAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.manage");
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.manage")) return actionError("Su rol no puede crear reglas.");

  const form = parseForm(ruleSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const data = ruleData(form.data);

  await getDb().$transaction(async (tx) => {
    const created = await tx.complianceRule.create({ data: { tenantId: tenant.id, ...data } });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "compliance.rule.create",
      entity: "ComplianceRule",
      entityId: created.id,
      after: data,
    }, tx);
  });

  refresh(tenantSlug);
  return actionOk("Regla creada.");
}

export async function updateComplianceRuleAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.manage");
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.manage")) return actionError("Su rol no puede editar reglas.");

  const ruleId = toRecordId(formData.get("ruleId"));
  const form = parseForm(ruleSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const data = ruleData(form.data);

  const db = getDb();
  const rule = await db.complianceRule.findFirst({ where: { id: ruleId, tenantId: tenant.id } });
  if (!rule) return actionError("La regla no existe.");
  const comparable = (value: unknown) => (value instanceof Date ? value.getTime() : value);
  const changed = (Object.keys(data) as (keyof typeof data)[]).filter((key) => comparable(rule[key]) !== comparable(data[key]));
  if (changed.length === 0) return actionOk("No había cambios.");

  await db.$transaction(async (tx) => {
    await tx.complianceRule.updateMany({
      where: { id: rule.id, tenantId: tenant.id },
      data: { ...data, version: { increment: 1 } },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "compliance.rule.update",
      entity: "ComplianceRule",
      entityId: rule.id,
      before: Object.fromEntries(changed.map((key) => [key, rule[key]])),
      after: Object.fromEntries(changed.map((key) => [key, data[key]])),
    }, tx);
  });

  refresh(tenantSlug);
  return actionOk("Regla actualizada.");
}

export async function setComplianceRuleActiveAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.manage");
  await requireModuleEnabled(tenant.id, "compliance");
  if (!hasPermission(membership.role, "tenant.compliance.manage")) return actionError("Su rol no puede cambiar reglas.");

  const ruleId = toRecordId(formData.get("ruleId"));
  const active = formData.get("active") === "true";

  const changed = await getDb().$transaction(async (tx) => {
    const result = await tx.complianceRule.updateMany({
      where: { id: ruleId, tenantId: tenant.id, active: !active },
      data: { active },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: active ? "compliance.rule.reactivate" : "compliance.rule.deactivate",
      entity: "ComplianceRule",
      entityId: ruleId,
      before: { active: !active },
      after: { active },
    }, tx);
    return true;
  });
  if (!changed) return actionError("La regla no existe o ya estaba así. Recargue la página.");

  refresh(tenantSlug);
  return actionOk(active ? "Regla reactivada." : "Regla desactivada.");
}
