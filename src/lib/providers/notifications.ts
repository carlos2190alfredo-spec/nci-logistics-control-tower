import { Prisma } from "@/generated/prisma";
import type { NotificationChannel } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { noticeOffice } from "@/lib/server/event-notices";
import { logger } from "@/lib/server/logger";
import { hasPlanFeature } from "@/lib/server/plan-features";
import { trySendMail } from "@/lib/server/mail";
import { isUnconfiguredSupportMail } from "@/lib/server/support-mail-rules";

type NotificationInput = {
  tenantId: string;
  customerAccountId?: string | null;
  channel: NotificationChannel;
  recipient: string;
  subject: string;
  body: string;
  metadata?: Record<string, unknown>;
  /** Versión HTML del correo (ya escapada, de `email-templates.ts`). No se guarda: el reintento manda el texto. */
  html?: string;
  /** Motivo que queda en la fila si no hay destinatario; por defecto, el del correo de soporte sin configurar. */
  noRecipientMessage?: string;
};

/**
 * Registra y entrega una notificacion. Se invoca DESPUES de que la accion de
 * negocio ya se confirmo, asi que nunca lanza: un fallo de correo deja la fila
 * en FAILED (con el motivo, sin secretos, en `metadata.deliveryError`) y la
 * accion que la origino continua. Devuelve `null` solo si la propia fila no se
 * pudo persistir o actualizar (se registra en el log), o si el plan de la empresa no incluye avisos (AUTZ-06).
 * Los correos de contraseña, verificación e invitación no pasan por aquí: nunca dependen del plan.
 */
export async function sendLocalNotification(input: NotificationInput) {
  const db = getDb();

  let deliveryId: string;
  try {
    if (!(await hasPlanFeature(input.tenantId, "notifications"))) return null;
    const delivery = await db.notificationDelivery.create({
      data: {
        tenantId: input.tenantId,
        customerAccountId: input.customerAccountId ?? null,
        channel: input.channel,
        recipient: input.recipient,
        subject: input.subject,
        body: input.body,
        metadata: JSON.parse(
          JSON.stringify(input.metadata ?? {}),
        ) as Prisma.InputJsonValue,
      },
    });
    deliveryId = delivery.id;
  } catch (error) {
    logger.error("notification.persist_failed", {
      service: "notifications",
      tenantId: input.tenantId,
      outcome: "FAILED",
      safeMessage:
        error instanceof Error ? error.message.slice(0, 200) : "persist failed",
    });
    return null;
  }

  // Los avisos a operaciones llegan además a la bandeja de cada persona de la oficina que se ocupa de ello.
  if (input.channel === "PORTAL" && input.recipient === "operations") {
    await noticeOffice({ tenantId: input.tenantId, subject: input.subject, body: input.body });
  }

  let failure: { code: string; message: string } | null = null;
  if (input.channel === "EMAIL" && isUnconfiguredSupportMail(input.recipient)) {
    // INT-11: la empresa no configuró su correo de operaciones. No se envía a una dirección de relleno: la fila queda
    // FAILED con el motivo y el log lo dice, en vez de perderse en silencio.
    failure = { code: "NO_RECIPIENT", message: input.noRecipientMessage ?? "La empresa no tiene configurado su correo de soporte." };
    logger.warn("notification.no_recipient", { service: "notifications", tenantId: input.tenantId, outcome: "FAILED" });
  } else if (input.channel === "EMAIL") {
    const result = await trySendMail(
      { to: input.recipient, subject: input.subject, text: input.body, ...(input.html ? { html: input.html } : {}) },
      {
        event: "notification.email_failed",
        component: "notifications",
        tenantId: input.tenantId,
      },
    );
    if (!result.ok) failure = { code: result.code, message: result.message };
  }

  try {
    return await db.notificationDelivery.update({
      where: { id: deliveryId },
      data: failure
        ? {
            status: "FAILED",
            metadata: JSON.parse(
              JSON.stringify({
                ...(input.metadata ?? {}),
                deliveryError: failure,
              }),
            ) as Prisma.InputJsonValue,
          }
        : { status: "SENT", sentAt: new Date() },
    });
  } catch (error) {
    logger.error("notification.status_update_failed", {
      service: "notifications",
      tenantId: input.tenantId,
      outcome: failure ? "FAILED" : "SENT",
      safeMessage:
        error instanceof Error
          ? error.message.slice(0, 200)
          : "status update failed",
    });
    return null;
  }
}
