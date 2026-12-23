import type { TenantRole } from "@/generated/prisma";
import { judgeLatePhoto, LATE_PHOTO_LIMIT, removalOf, type AssignmentSpan } from "@/lib/domain/reassign";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { audit } from "@/lib/server/audit";
import { getDb } from "@/lib/server/db";

/**
 * Fotos del conductor anterior después de un cambio en ruta (ADR-072). Sin "use server": solo la usa la ruta de subida,
 * que ya resolvió empresa, sesión y ficha de conductor. Todo se consulta acotado a esa empresa.
 */
export async function loadAssignmentSpans(tenantId: string, tripId: string): Promise<AssignmentSpan[]> {
  const rows = await getDb().tripAssignment.findMany({
    where: { tenantId, tripId },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true, driver: { select: { userId: true } } },
  });
  return rows.map((row) => ({ createdAt: row.createdAt, driverUserId: row.driver.userId }));
}

const refused = (message: string) => ({ kind: "refused" as const, message });

export async function authorizeLatePhoto(input: {
  tenantId: string;
  tripId: string;
  userId: string;
  capturedAtDevice: number;
  deviceNow: number;
  receivedAt: Date;
}): Promise<
  | { kind: "stranger" }
  | { kind: "refused"; message: string }
  | { kind: "ok"; trip: { id: string; reference: string }; proofId: string | null }
> {
  const { tenantId, tripId, userId } = input;
  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId },
    select: { id: true, reference: true, status: true, proof: { select: { id: true, status: true } } },
  });
  if (!trip) return { kind: "stranger" };
  const removal = removalOf(await loadAssignmentSpans(tenantId, tripId), userId);
  if (!removal) return { kind: "stranger" };
  // Un cambio anterior a la salida (el viaje aún no rodaba) no deja fotos pendientes: es como no haberlo llevado.
  const departed = await db.tripEvent.findFirst({
    where: { tenantId, tripId, toStatus: "EN_ROUTE_TO_ORIGIN" },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  if (!departed || departed.createdAt > removal.removedAt) return { kind: "stranger" };

  if (TERMINAL_TRIP_STATUSES.includes(trip.status) || trip.proof?.status === "APPROVED") {
    return refused("El viaje fue reasignado y su entrega ya se cerró. Esta foto no se acepta.");
  }
  const verdict = judgeLatePhoto({ ...removal, capturedAtDevice: input.capturedAtDevice, deviceNow: input.deviceNow, receivedAt: input.receivedAt });
  if (!verdict.ok) {
    return refused(
      verdict.reason === "window"
        ? "El viaje fue reasignado hace más de 72 horas. Esta foto ya no se acepta."
        : verdict.reason === "after_change"
          ? "El viaje fue reasignado antes de tomar esta foto. No se acepta."
          : "El viaje fue reasignado y no se pudo comprobar la hora de esta foto. No se acepta.",
    );
  }
  const already = await db.fileAttachment.count({
    where: { tenantId, tripId, uploadedById: userId, createdAt: { gte: removal.removedAt } },
  });
  if (already >= LATE_PHOTO_LIMIT) return refused("El viaje fue reasignado y ya se recibieron todas las fotos permitidas.");
  return { kind: "ok", trip: { id: trip.id, reference: trip.reference }, proofId: trip.proof?.status === "SUBMITTED" ? trip.proof.id : null };
}

/**
 * Al enviar la evidencia, las fotos que dejaron conductores anteriores en la calle entran en la misma revisión (el
 * teléfono del conductor actual solo conoce las suyas). Las rechazadas por operaciones no vuelven.
 */
export async function linkPreviousDriverEvidence(tenantId: string, tripId: string, proofId: string) {
  const spans = await loadAssignmentSpans(tenantId, tripId);
  const previous = [...new Set(spans.map((span) => span.driverUserId))].filter(
    (userId): userId is string => userId !== null && removalOf(spans, userId) !== null,
  );
  if (previous.length === 0) return;
  const db = getDb();
  const attachments = await db.fileAttachment.findMany({
    where: { tenantId, tripId, uploadedById: { in: previous }, status: "AVAILABLE", rejectedAt: null },
    select: { objectKey: true },
  });
  const objectKeys = attachments.map((item) => item.objectKey).filter((key): key is string => Boolean(key));
  if (objectKeys.length === 0) return;
  await db.document.updateMany({
    where: { tenantId, tripId, proofId: null, objectKey: { in: objectKeys } },
    data: { proofId },
  });
}

export async function recordLatePhoto(input: {
  tenantId: string;
  tripId: string;
  userId: string;
  userRole: TenantRole;
  fileAttachmentId: string;
}) {
  await audit({
    tenantId: input.tenantId,
    actorId: input.userId,
    actorRole: input.userRole,
    action: "evidence.late_upload",
    entity: "Trip",
    entityId: input.tripId,
    after: { fileAttachmentId: input.fileAttachmentId },
  });
}
