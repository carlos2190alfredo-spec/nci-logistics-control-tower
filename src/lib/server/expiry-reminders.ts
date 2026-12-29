/**
 * Envío de los recordatorios de vencimientos. Lo llama el mantenimiento diario. Solo empresas activas que lo hayan
 * encendido y con la función de plan «Avisos»; cada persona recibe un correo con lo que ella puede resolver.
 *
 * Primero se reserva en `expiry_reminders` y después se envía: dos corridas a la vez no repiten. Un correo que no
 * sale queda en `notification_deliveries` y lo reintenta la tarea de correos. Sin "use server": no es un endpoint.
 */
import { createHash } from "node:crypto";
import { getRolesForPermission } from "@/lib/domain/tenant-permissions";
import {
  containerReminder,
  documentReminder,
  REMINDER_PERMISSION,
  reminderKey,
  reminderParagraphs,
  serviceReminder,
  type ReminderItem,
} from "@/lib/domain/expiry-reminders";
import { ATTENTION_LIMITS } from "@/lib/domain/attention";
import { normalizeFleetCode } from "@/lib/fleet/asset-code";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { getContainerDeadlines } from "@/lib/server/container-data";
import { getDb } from "@/lib/server/db";
import { partyNoticeEmail } from "@/lib/server/email-templates";
import { logger } from "@/lib/server/logger";
import { getServicesDue } from "@/lib/server/maintenance-data";
import { isModuleEnabled } from "@/lib/server/modules";
import { hasPlanFeature } from "@/lib/server/plan-features";

/** El mantenimiento tiene 60 s en total: lo que no alcance a salir hoy sale mañana (no queda reservado). */
export const REMINDERS_TIME_BUDGET_MS = 10_000;

export type ReminderSummary = { tenants: number; reminders: number; emails: number; failedTenants: number; skippedTenants: number };

/** Los servicios no tienen identificador propio (van por código de activo): se deriva uno estable. */
function assetId(assetType: string, assetCode: string): string {
  const hex = createHash("sha256").update(`${assetType}:${normalizeFleetCode(assetCode)}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Todo lo que hoy toca recordar en una empresa, según sus módulos. */
export async function collectReminders(tenantId: string, now: Date = new Date()): Promise<ReminderItem[]> {
  const [compliance, maintenance, containers] = await Promise.all([
    isModuleEnabled(tenantId, "compliance"),
    isModuleEnabled(tenantId, "maintenance"),
    isModuleEnabled(tenantId, "containers"),
  ]);
  const items: (ReminderItem | null)[] = [];
  if (compliance) {
    const documents = await getDb().complianceDocument.findMany({
      where: {
        tenantId,
        // Un año y pico cubre cualquier plazo de aviso razonable.
        expiresAt: { not: null, lte: new Date(now.getTime() + 400 * 86_400_000) },
        status: { notIn: ["RECHAZADO", "SUSPENDIDO", "REEMPLAZADO", "NO_APLICABLE"] },
      },
      select: { id: true, name: true, entityType: true, expiresAt: true, alertDaysBefore: true },
      orderBy: { expiresAt: "asc" },
      take: 5000,
    });
    items.push(...documents.map((document) => documentReminder(document, now)));
  }
  if (maintenance) {
    const services = await getServicesDue(tenantId, now);
    items.push(...services.map((due) => serviceReminder(due, assetId(due.assetType, due.assetCode))));
  }
  if (containers) {
    const open = await getContainerDeadlines(tenantId, ATTENTION_LIMITS.containerDueDays, now);
    items.push(...open.map((container) => containerReminder(container, now)));
  }
  return items.filter((item): item is ReminderItem => item !== null);
}

async function remindTenant(tenant: { id: string; name: string }, now: Date): Promise<{ reminders: number; emails: number }> {
  const db = getDb();
  const items = await collectReminders(tenant.id, now);
  if (!items.length) return { reminders: 0, emails: 0 };

  const members = await db.tenantMembership.findMany({
    where: { tenantId: tenant.id, active: true, role: { not: "DRIVER" }, user: { active: true } },
    select: { role: true, user: { select: { email: true } } },
  });
  const recipients = members
    .map((member) => ({
      email: member.user.email,
      categories: new Set(
        Object.entries(REMINDER_PERMISSION)
          .filter(([, permission]) => getRolesForPermission(permission).includes(member.role))
          .map(([category]) => category),
      ),
    }))
    .filter((recipient) => recipient.categories.size > 0);
  // Lo que nadie puede resolver no se reserva: se avisará cuando haya alguien.
  const addressed = items.filter((item) => recipients.some((recipient) => recipient.categories.has(item.category)));
  if (!addressed.length) return { reminders: 0, emails: 0 };

  const claimed = await db.expiryReminder.createManyAndReturn({
    data: addressed.map((item) => ({
      tenantId: tenant.id,
      subjectType: item.subjectType,
      subjectId: item.subjectId,
      dueOn: new Date(`${item.dueOn}T00:00:00Z`),
      stage: item.stage,
    })),
    skipDuplicates: true,
    select: { subjectType: true, subjectId: true, dueOn: true, stage: true },
  });
  const fresh = new Set(claimed.map((row) => reminderKey({ ...row, dueOn: row.dueOn.toISOString().slice(0, 10) })));
  const pending = addressed.filter((item) => fresh.has(reminderKey(item)));
  if (!pending.length) return { reminders: 0, emails: 0 };

  let emails = 0;
  for (const recipient of recipients) {
    const own = pending.filter((item) => recipient.categories.has(item.category));
    if (!own.length) continue;
    const content = partyNoticeEmail({
      tenantName: tenant.name,
      headline: own.length === 1 ? "Recordatorio: 1 vencimiento" : `Recordatorio: ${own.length} vencimientos`,
      paragraphs: reminderParagraphs(own),
    });
    await sendLocalNotification({
      tenantId: tenant.id,
      channel: "EMAIL",
      recipient: recipient.email,
      subject: content.subject,
      body: content.text,
      html: content.html,
      // Si la empresa lo apaga, el reintento tampoco lo manda.
      metadata: { emailPref: "emailExpiryReminders" },
    });
    emails += 1;
  }
  return { reminders: pending.length, emails };
}

export async function sendExpiryReminders(now: Date = new Date(), timeBudgetMs = REMINDERS_TIME_BUDGET_MS): Promise<ReminderSummary> {
  const enabled = await getDb().tenantSettings.findMany({
    where: { notificationPrefs: { path: ["emailExpiryReminders"], equals: true }, tenant: { status: "ACTIVE" } },
    select: { tenant: { select: { id: true, name: true } } },
    orderBy: { tenantId: "asc" },
  });
  const summary: ReminderSummary = { tenants: 0, reminders: 0, emails: 0, failedTenants: 0, skippedTenants: 0 };
  const startedAt = Date.now();
  for (const { tenant } of enabled) {
    if (Date.now() - startedAt > timeBudgetMs) {
      summary.skippedTenants += 1;
      continue;
    }
    try {
      if (!(await hasPlanFeature(tenant.id, "notifications"))) continue;
      const result = await remindTenant(tenant, now);
      summary.tenants += 1;
      summary.reminders += result.reminders;
      summary.emails += result.emails;
    } catch (error) {
      summary.failedTenants += 1;
      logger.error("expiry_reminders.failed", {
        service: "maintenance",
        tenantId: tenant.id,
        safeMessage: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      });
    }
  }
  return summary;
}
