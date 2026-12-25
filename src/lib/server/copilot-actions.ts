"use server";

import { tenantCalendarDate } from "@/lib/datetime";
import { revalidatePath } from "next/cache";
import type { Prisma, TenantRole } from "@/generated/prisma";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { runCopilot, type CopilotLog, type CopilotPurpose } from "@/lib/ai/copilot-actions";
import { getDeepSeekHealthStatus } from "@/lib/ai/deepseek-health";
import { hasExternalAiConsent } from "@/lib/ai/external-consent";
import type { CopilotResult } from "@/lib/ai/report";

async function logInvocation(db: Prisma.TransactionClient, tenantId: string, userId: string, requestId: string, purpose: string, log: CopilotLog) {
  await db.aiInvocation.create({ data: { tenantId, userId, requestId, purpose, ...log } });

  // Clave diaria (@db.Date) por día de la EMPRESA: el cupo del día no se reinicia a las 19:00 de Panamá.
  const today = tenantCalendarDate(new Date()) ?? new Date();
  const counts = {
    successCount: log.status === "SUCCESS" ? 1 : 0,
    failureCount: log.status === "FALLBACK" ? 1 : 0,
    fallbackCount: log.fallbackUsed ? 1 : 0,
    blockedCount: log.status === "BLOCKED" ? 1 : 0,
    promptTokens: log.promptTokens,
    completionTokens: log.completionTokens,
    totalTokens: log.totalTokens,
  };

  await db.aiUsageDaily.upsert({
    where: { tenantId_date: { tenantId, date: today } },
    create: { tenantId, date: today, requestCount: 1, ...counts },
    update: {
      requestCount: { increment: 1 },
      ...Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, { increment: value }])),
    },
  });
}

async function summarize(
  formData: FormData,
  purpose: CopilotPurpose,
  roles: TenantRole[],
): Promise<CopilotResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, roles);

  const aiSetting = await getDb().tenantAiSetting.findUnique({ where: { tenantId: tenant.id } });
  if (!aiSetting?.enabled) {
    return { status: "off", message: "El motor IA está apagado. Actívelo en Recomendaciones." };
  }

  const requestId = crypto.randomUUID();
  const { result, log } = await runCopilot(purpose, {
    tenantId: tenant.id,
    userId: user.id,
    requestId,
    externalAiConsent: hasExternalAiConsent(aiSetting.config),
  });

  // La llamada al proveedor ya ocurrió; su registro de uso y su constancia se guardan juntos.
  await getDb().$transaction(async (tx) => {
    await logInvocation(tx, tenant.id, user.id, requestId, purpose, log);
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: `ai.copilot.${purpose}`,
      entity: "Tenant",
      entityId: tenant.id,
      after: { provider: log.provider, status: log.status, errorCode: log.errorCode ?? null },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/admin/operations-copilot`);
  return result;
}

export async function generateOperationsSummaryAction(formData: FormData) {
  return summarize(formData, "operations_summary", ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER"]);
}

export async function summarizeFeedbackAction(formData: FormData) {
  return summarize(formData, "feedback_summary", ["TENANT_OWNER", "TENANT_ADMIN"]);
}

export async function summarizeIncidentsAction(formData: FormData) {
  return summarize(formData, "incident_summary", ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER"]);
}

export async function getCopilotStatusAction(tenantSlug: string) {
  const { tenant } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER",
  ]);

  const db = getDb();
  const aiSetting = await db.tenantAiSetting.findUnique({ where: { tenantId: tenant.id } });
  const aiEnabled = aiSetting?.enabled ?? false;
  const externalAiConsent = hasExternalAiConsent(aiSetting?.config);
  const health = getDeepSeekHealthStatus(aiEnabled, externalAiConsent);

  // Clave diaria (@db.Date) por día de la EMPRESA: el cupo del día no se reinicia a las 19:00 de Panamá.
  const today = tenantCalendarDate(new Date()) ?? new Date();
  const usage = await db.aiUsageDaily.findUnique({
    where: { tenantId_date: { tenantId: tenant.id, date: today } },
  });

  const recentInvocations = await db.aiInvocation.findMany({
    where: { tenantId: tenant.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      purpose: true,
      provider: true,
      status: true,
      durationMs: true,
      fallbackUsed: true,
      createdAt: true,
    },
  });

  return {
    health,
    aiEnabled,
    usage: usage ?? null,
    recentInvocations,
  };
}
