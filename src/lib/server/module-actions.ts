"use server";

import { revalidatePath } from "next/cache";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { isModuleLocked, isModuleNotInPlan } from "@/lib/server/modules";
import { isOptionalModuleKey, moduleFeatureKey, OPTIONAL_MODULES } from "@/lib/modules";

/**
 * Enciende o apaga un módulo opcional del tenant (ADR-039). Solo quien puede editar
 * la configuración; el tenant sale de la ruta y de la membresía, nunca del formulario.
 * Apagar un módulo no borra datos: solo oculta la sección.
 */
export async function setTenantModuleAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.settings.edit");
  const key = String(formData.get("module") ?? "");
  const enabledRaw = String(formData.get("enabled") ?? "");
  if (!isOptionalModuleKey(key) || (enabledRaw !== "true" && enabledRaw !== "false")) {
    return actionError("Módulo no válido.");
  }
  const enabled = enabledRaw === "true";
  if (enabled && isModuleLocked(key)) {
    return actionError("No se puede activar: el texto de consentimiento está pendiente de revisión legal.");
  }
  if (enabled && (await isModuleNotInPlan(tenant.id, key))) {
    return actionError("No se puede activar: ese módulo no está incluido en su plan.");
  }
  const featureKey = moduleFeatureKey(key);

  await getDb().$transaction(async (tx) => {
    await tx.tenantFeature.upsert({
      where: { tenantId_key: { tenantId: tenant.id, key: featureKey } },
      update: { enabled },
      create: { tenantId: tenant.id, key: featureKey, enabled },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: enabled ? "module.enable" : "module.disable",
      entity: "TenantFeature",
      entityId: featureKey,
      after: { enabled },
    }, tx);
  });
  revalidatePath(`/t/${tenantSlug}`, "layout");
  const label = OPTIONAL_MODULES.find((module) => module.key === key)?.label ?? key;
  return actionOk(enabled ? `«${label}» activado.` : `«${label}» desactivado. Sus datos se conservan.`);
}
