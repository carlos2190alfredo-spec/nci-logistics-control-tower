"use server";

import { toRecordId } from "@/lib/ids";
import { actionError, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import type { AiRecommendationStatus, Prisma } from "@/generated/prisma";
import { audit, auditAccessCut } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { buildTenantContext } from "@/lib/ai/context-builder";
import {
  EXTERNAL_AI_PROVIDER,
  hasExternalAiConsent,
  isExternalAiAllowed,
  withExternalAiConsent,
  withoutExternalAiConsent,
} from "@/lib/ai/external-consent";
import { RulesBasedRecommendationEngine } from "@/lib/ai/recommendations";

export async function changeRecommendationStatusAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const recommendationId = toRecordId(formData.get("recommendationId"));
  const newStatus = String(formData.get("status") ?? "") as AiRecommendationStatus;
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER",
  ]);

  const validStatuses: AiRecommendationStatus[] = ["PENDING", "VIEWED", "ACTED", "DISMISSED"];
  if (!validStatuses.includes(newStatus)) return idleActionResult;

  const db = getDb();
  const rec = await db.aiRecommendation.findFirst({
    where: { id: recommendationId, tenantId: tenant.id },
  });
  if (!rec) return actionError("La recomendación no existe en su empresa.");

  const now = new Date();
  await db.$transaction(async (tx) => {
    await tx.aiRecommendation.update({
      where: { id: recommendationId },
      data: {
        status: newStatus,
        viewedAt: newStatus === "VIEWED" ? now : rec.viewedAt,
        actedAt: newStatus === "ACTED" ? now : rec.actedAt,
        dismissedAt: newStatus === "DISMISSED" ? now : rec.dismissedAt,
      },
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: `recommendation.${newStatus.toLowerCase()}`,
      entity: "AiRecommendation",
      entityId: recommendationId,
      before: { status: rec.status },
      after: { status: newStatus },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/recommendations`);
  return idleActionResult;
}

export async function generateRecommendationsAction(formData: FormData) {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN",
  ]);

  const db = getDb();

  const aiSetting = await db.tenantAiSetting.findUnique({
    where: { tenantId: tenant.id },
  });
  if (!aiSetting?.enabled) return;

  const context = await buildTenantContext(tenant.id);
  const engine = new RulesBasedRecommendationEngine();
  const result = engine.evaluate(tenant.id, context);

  await db.$transaction(async (tx) => {
    for (const rec of result.recommendations) {
      const existing = await tx.aiRecommendation.findFirst({
        where: {
          tenantId: tenant.id,
          ruleId: rec.ruleId,
          status: { in: ["PENDING", "VIEWED"] },
        },
      });
      if (existing) continue;

      await tx.aiRecommendation.create({
        data: {
          tenantId: tenant.id,
          ruleId: rec.ruleId,
          type: rec.type,
          priority: rec.priority,
          title: rec.title,
          description: rec.description,
          data: (rec.data ?? {}) as Record<string, string | number>,
          actionRequired: rec.actionRequired,
        },
      });
    }

    await tx.aiInsightEvent.create({
      data: {
        tenantId: tenant.id,
        type: "manual_generation",
        rulesRun: result.rulesRun,
        matchesFound: result.matchesFound,
        durationMs: result.durationMs,
        data: { triggeredBy: user.id },
      },
    });

    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "ai.generate_recommendations",
      entity: "AiInsightEvent",
      after: { rulesRun: result.rulesRun, matchesFound: result.matchesFound },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/recommendations`);
}

/**
 * Consentimiento SEPARADO para enviar datos a un proveedor externo de IA (INT-02). Solo el propietario, porque es una
 * transferencia de datos personales a un tercero fuera del país. Activar el «Motor IA» no lo concede.
 */
export async function setExternalAiConsentAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const grant = formData.get("grant") === "yes";
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, ["TENANT_OWNER"]);
  // Retirar el permiso siempre se puede; concederlo, no hasta que exista revisión legal.
  if (grant && !isExternalAiAllowed()) return idleActionResult;
  if (grant) {
    const identity = await requireRecentIdentity();
    if (identity) return identity;
  }
  // Sin la casilla de comprensión marcada no se concede (la página la exige; el servidor no se fía de ella).
  if (grant && formData.get("understood") !== "on") {
    revalidatePath(`/t/${tenantSlug}/admin/recommendations`);
    return idleActionResult;
  }

  const db = getDb();
  const existing = await db.tenantAiSetting.findUnique({ where: { tenantId: tenant.id } });
  const before = hasExternalAiConsent(existing?.config);
  const nextConfig = grant ? withExternalAiConsent(existing?.config, user.id) : withoutExternalAiConsent(existing?.config);

  const save = (client: Prisma.TransactionClient) =>
    client.tenantAiSetting.upsert({
      where: { tenantId: tenant.id },
      update: { config: nextConfig as Prisma.InputJsonValue },
      create: { tenantId: tenant.id, enabled: false, config: nextConfig as Prisma.InputJsonValue },
    });
  const entry = {
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    entity: "TenantAiSetting",
    before: { externalAiConsent: before },
    after: { externalAiConsent: grant, provider: EXTERNAL_AI_PROVIDER },
  };

  if (grant) {
    await db.$transaction(async (tx) => {
      await save(tx);
      await audit({ ...entry, action: "ai.external_consent.grant" }, tx);
    });
  } else {
    // Retirar corta el envío de datos a un tercero: no se revierte si la constancia falla.
    await save(db);
    await auditAccessCut({ ...entry, action: "ai.external_consent.revoke" });
  }

  revalidatePath(`/t/${tenantSlug}/admin/recommendations`);
  revalidatePath(`/t/${tenantSlug}/admin/operations-copilot`);
  return idleActionResult;
}

export async function toggleAiSettingAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN",
  ]);

  const db = getDb();
  const existing = await db.tenantAiSetting.findUnique({
    where: { tenantId: tenant.id },
  });

  // Con el permiso de IA externa ya concedido, encender el motor vuelve a enviar datos a un tercero.
  if (!existing?.enabled && hasExternalAiConsent(existing?.config)) {
    const identity = await requireRecentIdentity();
    if (identity) return identity;
  }

  const newEnabled = existing ? !existing.enabled : true;

  await db.$transaction(async (tx) => {
    if (existing) {
      await tx.tenantAiSetting.update({
        where: { tenantId: tenant.id },
        data: { enabled: newEnabled },
      });
    } else {
      await tx.tenantAiSetting.create({
        data: { tenantId: tenant.id, enabled: true },
      });
    }
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: newEnabled ? "ai.enable" : "ai.disable",
      entity: "TenantAiSetting",
      before: { enabled: existing?.enabled ?? false },
      after: { enabled: newEnabled },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/recommendations`);
  return idleActionResult;
}
