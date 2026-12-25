"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  normalizeRecipientEmail,
  TRACKING_MAX_ACTIVE_LINKS_PER_TRIP,
  TRACKING_TTL_DAYS,
  trackingExpiry,
} from "@/lib/domain/tracking";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { appUrl } from "@/lib/server/app-url";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { createOpaqueToken, hashToken } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { trackingLinkEmail } from "@/lib/server/email-templates";
import { trySendMail } from "@/lib/server/mail";
import { requireModuleEnabled } from "@/lib/server/modules";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { customerVisibleStatus } from "@/lib/domain/state-machine";

/**
 * Seguimiento para el cliente final (ADR-043). Permiso `tenant.tracking.manage` (roles de despacho) + módulo
 * `tracking` encendido. El tenant sale de la sesión; el viaje que llega del formulario se verifica contra él.
 * El token solo se devuelve una vez (a quien crea el enlace); en la base queda su hash SHA-256.
 */

export type TrackingLinkResult = ActionResult & { url?: string };

const MAIL_LIMIT_PER_HOUR = 30;

const createSchema = z.object({
  tripId: z.string().uuid("Viaje no válido."),
  recipientEmail: z.string().trim().max(254).optional(),
});

export async function createTrackingLinkAction(
  tenantSlug: string,
  _previous: TrackingLinkResult,
  formData: FormData,
): Promise<TrackingLinkResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.tracking.manage");
  await requireModuleEnabled(tenant.id, "tracking");

  const parsed = createSchema.safeParse({
    tripId: String(formData.get("tripId") ?? ""),
    recipientEmail: String(formData.get("recipientEmail") ?? ""),
  });
  if (!parsed.success) return actionError("Viaje no válido.");

  const rawEmail = parsed.data.recipientEmail ?? "";
  const recipientEmail = rawEmail ? normalizeRecipientEmail(rawEmail) : null;
  if (rawEmail && !recipientEmail) {
    const message = "Escriba un solo correo válido, p. ej. cliente@empresa.com, o déjelo vacío.";
    return actionError(message, { fieldErrors: { recipientEmail: message } });
  }

  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: parsed.data.tripId, tenantId: tenant.id },
    select: { id: true, reference: true, status: true },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");
  if (trip.status === "CANCELLED") return actionError("El viaje está cancelado: no se comparte su seguimiento.");

  const now = new Date();
  const active = await db.trackingLink.count({
    where: { tenantId: tenant.id, tripId: trip.id, revokedAt: null, expiresAt: { gt: now } },
  });
  if (active >= TRACKING_MAX_ACTIVE_LINKS_PER_TRIP) {
    return actionError(`Este viaje ya tiene ${TRACKING_MAX_ACTIVE_LINKS_PER_TRIP} enlaces vigentes. Revoque alguno para crear otro.`);
  }

  if (recipientEmail) {
    // Cada correo sale del dominio de la plataforma a un tercero: se limita por empresa.
    const outcome = await enforceRateLimit({
      scope: "tenant.tracking_mail",
      key: tenant.id,
      limit: MAIL_LIMIT_PER_HOUR,
      windowSeconds: 60 * 60,
    });
    if (!outcome.allowed) {
      return actionError("Se alcanzó el límite de correos de seguimiento por hora. Intente más tarde o cree el enlace sin correo.");
    }
  }

  const token = createOpaqueToken();
  await db.$transaction(async (tx) => {
    const link = await tx.trackingLink.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        tokenHash: hashToken(token),
        recipientEmail,
        createdById: user.id,
        expiresAt: trackingExpiry(now),
      },
      select: { id: true },
    });
    // La auditoría guarda solo si hubo correo: ni el token ni la dirección.
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tracking.link.create",
      entity: "TrackingLink",
      entityId: link.id,
      after: { tripId: trip.id, withEmail: Boolean(recipientEmail) },
    }, tx);
  });
  const url = appUrl(`/seguimiento/${encodeURIComponent(token)}`);

  let message = `Enlace de seguimiento creado para ${trip.reference}. Cópielo ahora: no se vuelve a mostrar.`;
  if (recipientEmail) {
    const content = trackingLinkEmail({
      tenantName: tenant.name,
      reference: trip.reference,
      statusLabel: customerVisibleStatus[trip.status],
      trackingUrl: url,
      expiresInDays: TRACKING_TTL_DAYS,
    });
    const sent = await trySendMail(
      { to: recipientEmail, subject: content.subject, text: content.text, html: content.html },
      { event: "tracking.email_failed", component: "tracking", tenantId: tenant.id },
    );
    message = sent.ok
      ? `Enlace creado y enviado por correo para ${trip.reference}. También puede copiarlo ahora.`
      : `Enlace creado para ${trip.reference}, pero el correo no se pudo enviar. Cópielo ahora y compártalo por otro medio.`;
  }

  revalidatePath(`/t/${tenantSlug}/trips`);
  return { ...actionOk(message), url };
}

const revokeSchema = z.object({ linkId: z.string().uuid() });

/** Revoca un enlace. No exige el módulo encendido: apagar el módulo no debe impedir cortar un acceso. */
export async function revokeTrackingLinkAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.tracking.manage");
  const parsed = revokeSchema.safeParse({ linkId: String(formData.get("linkId") ?? "") });
  if (!parsed.success) return actionError("Enlace no válido.");

  const revoked = await getDb().$transaction(async (tx) => {
    const result = await tx.trackingLink.updateMany({
      where: { id: parsed.data.linkId, tenantId: tenant.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "tracking.link.revoke",
      entity: "TrackingLink",
      entityId: parsed.data.linkId,
    }, tx);
    return true;
  });
  if (!revoked) return actionError("El enlace no existe, ya estaba revocado o no pertenece a esta empresa.");

  revalidatePath(`/t/${tenantSlug}/trips`);
  return actionOk("Enlace revocado: ya no muestra nada.");
}
