import { hasPermission } from "@/lib/domain/tenant-permissions";
import { isEvidenceFileReadable, isOperationsPhotoKey } from "@/lib/domain/proof-evidence";
import type { TenantRole } from "@/generated/prisma";
import { isUuid } from "@/lib/ids";
import type { OptionalModuleKey } from "@/lib/modules";
import { getDb } from "@/lib/server/db";

type Viewer = { tenantId: string; role: TenantRole };

/** Tope de líneas y de historial que caben en una ficha. */
const LINES_LIMIT = 200;

/**
 * Todo lo que la ficha de un viaje puede enseñar, abierto o ya terminado. La empresa sale de la sesión verificada y
 * cada consulta la lleva. Lo que el rol no puede ver (o el módulo apagado o fuera del plan) no se lee: llega `null`.
 * `modules` son los encendidos de la empresa (`getEnabledModules`).
 */
export async function getTripDetail(viewer: Viewer, tripId: string, modules: readonly OptionalModuleKey[]) {
  if (!hasPermission(viewer.role, "tenant.view")) throw new Error("El rol no tiene acceso a la vista operativa de la empresa.");
  if (!isUuid(tripId)) return null;
  const db = getDb();
  const { tenantId } = viewer;
  const can = (permission: Parameters<typeof hasPermission>[1]) => hasPermission(viewer.role, permission);

  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId },
    include: {
      customerAccount: { select: { id: true, name: true } },
      serviceType: { select: { name: true, requiresEquipment: true } },
      driver: { select: { code: true, name: true, phone: true } },
      vehicle: { select: { code: true, plate: true, type: true } },
      equipment: { select: { code: true, plate: true, type: true } },
      serviceRequest: { select: { reference: true, priority: true, source: true, cargoDetails: true, customerNotes: true } },
      stops: { orderBy: { sequence: "asc" } },
      events: { orderBy: { createdAt: "asc" }, take: LINES_LIMIT },
      incidents: { orderBy: { createdAt: "asc" }, take: LINES_LIMIT },
      // Sin la firma: el dibujo no sale de la base para mostrar una ficha.
      proof: { select: { id: true, status: true, receiverName: true, observation: true, deliveredAt: true, approvedAt: true, rejectionReason: true } },
    },
  });
  if (!trip) return null;

  const seeEvidence = can("tenant.evidence.view");
  const [assignments, documents, attachments, containers, hazmat, entries, billingMark] = await Promise.all([
    db.tripAssignment.findMany({
      where: { tenantId, tripId: trip.id },
      orderBy: { createdAt: "asc" },
      take: LINES_LIMIT,
      include: {
        driver: { select: { code: true, name: true } },
        vehicle: { select: { code: true, plate: true } },
        equipment: { select: { code: true, plate: true } },
      },
    }),
    seeEvidence
      ? db.document.findMany({ where: { tenantId, tripId: trip.id }, orderBy: { createdAt: "asc" } })
      : [],
    seeEvidence
      ? db.fileAttachment.findMany({ where: { tenantId, tripId: trip.id }, select: { objectKey: true, status: true } })
      : [],
    can("tenant.containers.view") && modules.includes("containers")
      ? db.container.findMany({
          where: { tenantId, tripId: trip.id },
          select: { id: true, reference: true, containerNumber: true, status: true },
          orderBy: { reference: "asc" },
          take: LINES_LIMIT,
        })
      : null,
    can("tenant.hazmat.view") && modules.includes("hazmat")
      ? db.hazmatShipment.findMany({
          where: { tenantId, tripId: trip.id },
          select: { id: true, reference: true, productName: true, status: true },
          orderBy: { reference: "asc" },
          take: LINES_LIMIT,
        })
      : null,
    can("tenant.finance.view") && modules.includes("finance")
      ? db.tripFinancialEntry.findMany({ where: { tenantId, tripId: trip.id }, orderBy: { createdAt: "asc" }, take: LINES_LIMIT })
      : null,
    can("tenant.finance.view") && modules.includes("finance")
      ? db.tripBillingMark.findFirst({ where: { tenantId, tripId: trip.id } })
      : null,
  ]);

  // Los mismos archivos que ofrece el historial: los de la entrega y las fotos de operaciones que se pueden abrir.
  const statusByKey = new Map(attachments.map((file) => [file.objectKey, file.status]));
  const files = documents.filter(
    (document) =>
      (document.proofId || isOperationsPhotoKey(document.objectKey)) &&
      isEvidenceFileReadable({
        attachmentStatus: statusByKey.get(document.objectKey) ?? null,
        objectKey: document.objectKey,
        uploadedById: document.uploadedById,
      }),
  );

  const actorIds = [...new Set(assignments.map((row) => row.assignedById).filter((id): id is string => Boolean(id)))];
  const actors = actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];

  return {
    ...trip,
    // El motivo de las excepciones es interno: solo lo ven los roles con `tenant.exceptions.view`.
    events: can("tenant.exceptions.view") ? trip.events : trip.events.map((event) => ({ ...event, reason: null })),
    assignments,
    assignedByName: new Map(actors.map((actor) => [actor.id, actor.name])),
    files: seeEvidence ? files : null,
    containers,
    hazmat,
    finance: entries ? { entries, billingMark } : null,
  };
}

export type TripDetail = NonNullable<Awaited<ReturnType<typeof getTripDetail>>>;
