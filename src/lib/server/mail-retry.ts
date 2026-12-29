import { Prisma } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";
import { trySendMail } from "@/lib/server/mail";
import { readEmailPrefs, type EmailPrefs } from "@/lib/domain/party-mail";
import { readExpiryReminderPref } from "@/lib/domain/expiry-reminders";

/**
 * Reintento de correos que no salieron (INT-12). Lo llama el mantenimiento diario. Los datos viven en la propia fila
 * de `notification_deliveries`: el contador de intentos va en `metadata.attempts`, sin migración.
 */

/** Cuenta el envío original: dos reintentos como máximo. */
export const MAIL_MAX_ATTEMPTS = 3;
/** Un aviso más viejo que esto ya no se manda: llegaría tarde y confundiría. */
export const MAIL_RETRY_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 25;
const TIME_BUDGET_MS = 10_000;

export type MailRetrySummary = { attempted: number; sent: number; failed: number };

/** Interruptores de la empresa que autorizan un correo y que el reintento vuelve a mirar. */
type RetryPref = keyof EmailPrefs | "emailExpiryReminders";

type DeliveryMetadata = {
  attempts?: number;
  deliveryError?: { code?: string; message?: string };
  trackingLinkId?: string;
  emailPref?: RetryPref;
  [key: string]: unknown;
};

const toJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

function canRetry(metadata: DeliveryMetadata): boolean {
  return (metadata.attempts ?? 1) < MAIL_MAX_ATTEMPTS && metadata.deliveryError?.code !== "NO_RECIPIENT";
}

/** Un enlace de seguimiento revocado o vencido ya no debe recibir avisos. */
async function trackingLinkGone(linkId: string | undefined, now: Date): Promise<boolean> {
  if (!linkId) return false;
  const link = await getDb().trackingLink.findFirst({
    where: { id: linkId, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  });
  return !link;
}

/** La empresa apagó después esos correos: lo pendiente ya no se manda. */
async function emailsTurnedOff(tenantId: string, pref: RetryPref | undefined): Promise<boolean> {
  if (!pref) return false;
  const settings = await getDb().tenantSettings.findUnique({ where: { tenantId }, select: { notificationPrefs: true } });
  if (pref === "emailExpiryReminders") return !readExpiryReminderPref(settings?.notificationPrefs);
  return !readEmailPrefs(settings?.notificationPrefs)[pref];
}

export async function retryFailedEmails(now: Date = new Date()): Promise<MailRetrySummary> {
  const db = getDb();
  const rows = await db.notificationDelivery.findMany({
    where: { channel: "EMAIL", status: "FAILED", createdAt: { gt: new Date(now.getTime() - MAIL_RETRY_WINDOW_MS) } },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: { id: true, metadata: true },
  });
  const due = rows.filter((row) => canRetry(row.metadata as DeliveryMetadata)).slice(0, BATCH_SIZE);

  const summary: MailRetrySummary = { attempted: 0, sent: 0, failed: 0 };
  const startedAt = Date.now();
  for (const { id } of due) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) break;
    // Reserva: solo quien logra pasar la fila de FAILED a QUEUED la envía.
    const claimed = await db.notificationDelivery.updateMany({ where: { id, status: "FAILED" }, data: { status: "QUEUED" } });
    if (claimed.count !== 1) continue;

    // Releída ya reservada: otra ejecución pudo gastar un intento entre la lista y la reserva.
    const row = await db.notificationDelivery.findUniqueOrThrow({ where: { id } });
    const metadata = row.metadata as DeliveryMetadata;
    if (!canRetry(metadata) || (await trackingLinkGone(metadata.trackingLinkId, now))) {
      await db.notificationDelivery.update({ where: { id }, data: { status: "FAILED" } });
      continue;
    }
    if (await emailsTurnedOff(row.tenantId, metadata.emailPref)) {
      // Sin más intentos, para que no ocupe el cupo de las siguientes corridas.
      await db.notificationDelivery.update({
        where: { id },
        data: { status: "FAILED", metadata: toJson({ ...metadata, attempts: MAIL_MAX_ATTEMPTS }) },
      });
      continue;
    }

    summary.attempted += 1;
    const attempts = (metadata.attempts ?? 1) + 1;
    const result = await trySendMail(
      { to: row.recipient, subject: row.subject, text: row.body },
      { event: "notification.email_retry_failed", component: "mail-retry", tenantId: row.tenantId },
    );
    if (result.ok) {
      summary.sent += 1;
      await db.notificationDelivery.update({
        where: { id },
        data: { status: "SENT", sentAt: new Date(), metadata: toJson({ ...metadata, attempts, deliveryError: undefined }) },
      });
      continue;
    }
    summary.failed += 1;
    await db.notificationDelivery.update({
      where: { id },
      data: {
        status: "FAILED",
        metadata: toJson({ ...metadata, attempts, deliveryError: { code: result.code, message: result.message } }),
      },
    });
    if (attempts >= MAIL_MAX_ATTEMPTS) {
      logger.warn("notification.email_abandoned", { service: "notifications", tenantId: row.tenantId, outcome: "FAILED" });
    }
  }
  return summary;
}
