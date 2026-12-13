import type { TripStatus } from "@/generated/prisma";
import { TRACKING_MILESTONES, isTrackingMilestone } from "@/lib/domain/tracking";
import { getDb } from "@/lib/server/db";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { trackingMilestoneEmail } from "@/lib/server/email-templates";
import { logger } from "@/lib/server/logger";
import { trySendMail } from "@/lib/server/mail";
import { getEnabledModules } from "@/lib/server/modules";

/**
 * Correos en hitos del seguimiento (ADR-043). Se llama DESPUÉS de confirmar una transición de estado y nunca
 * lanza: un fallo de correo no debe revertir ni abortar el cambio de estado.
 *
 * Idempotencia: antes de enviar se reserva (enlace, estado) en `tracking_notifications` (UNIQUE). Si la cola
 * offline reintenta la misma transición o dos pestañas avanzan a la vez, solo una reserva gana y solo ella
 * envía. Si el envío falla, el aviso queda anotado como fallido y lo reintenta el mantenimiento diario (INT-12);
 * solo si no se puede ni anotar se libera la reserva.
 *
 * Archivo SIN "use server": no es un endpoint.
 */
export async function notifyTrackingMilestone(input: {
  tenantId: string;
  tripId: string;
  toStatus: TripStatus;
}): Promise<void> {
  try {
    if (!isTrackingMilestone(input.toStatus)) return;
    const milestone = TRACKING_MILESTONES[input.toStatus];
    if (!milestone) return;
    if (!(await getEnabledModules(input.tenantId)).includes("tracking")) return;

    const db = getDb();
    const now = new Date();
    const links = await db.trackingLink.findMany({
      where: {
        tenantId: input.tenantId,
        tripId: input.tripId,
        revokedAt: null,
        expiresAt: { gt: now },
        recipientEmail: { not: null },
      },
      select: {
        id: true,
        recipientEmail: true,
        trip: { select: { reference: true } },
        tenant: { select: { name: true } },
      },
    });

    for (const link of links) {
      if (!link.recipientEmail) continue;
      let reservationId: string;
      try {
        const reservation = await db.trackingNotification.create({
          data: { linkId: link.id, toStatus: input.toStatus },
          select: { id: true },
        });
        reservationId = reservation.id;
      } catch (error) {
        if (isUniqueViolation(error)) continue; // ya se avisó este hito a este enlace
        throw error;
      }
      const content = trackingMilestoneEmail({
        tenantName: link.tenant.name,
        reference: link.trip.reference,
        headline: milestone.headline,
        detail: milestone.detail,
      });
      const sent = await trySendMail(
        { to: link.recipientEmail, subject: content.subject, text: content.text, html: content.html },
        { event: "tracking.milestone_email_failed", component: "tracking", tenantId: input.tenantId },
      );
      if (!sent.ok) {
        await db.notificationDelivery
          .create({
            data: {
              tenantId: input.tenantId,
              channel: "EMAIL",
              status: "FAILED",
              recipient: link.recipientEmail,
              subject: content.subject,
              body: content.text,
              metadata: { trackingLinkId: link.id, deliveryError: { code: sent.code, message: sent.message } },
            },
          })
          .catch(() => db.trackingNotification.delete({ where: { id: reservationId } }).catch(() => undefined));
      }
    }
  } catch (error) {
    logger.error("tracking.milestone_failed", {
      service: "tracking",
      component: "tracking-notify",
      tenantId: input.tenantId,
      outcome: "FAILED",
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "error",
    });
  }
}
