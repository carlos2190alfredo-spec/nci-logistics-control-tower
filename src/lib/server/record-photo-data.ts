import { MAX_PHOTOS_PER_RECORD } from "@/lib/domain/record-photos";
import { getDb } from "@/lib/server/db";

export type RecordPhotoOwner = { containerId: string } | { hazmatShipmentId: string };

/** Fotos de un contenedor o carga, de la empresa ya verificada. Las que el antivirus rechazó no se listan. */
export function listRecordPhotos(tenantId: string, owner: RecordPhotoOwner) {
  return getDb().fileAttachment.findMany({
    where: { tenantId, ...owner, rejectedAt: null, status: { not: "REJECTED" } },
    orderBy: { createdAt: "asc" },
    select: { id: true, filename: true, status: true, createdAt: true },
    take: MAX_PHOTOS_PER_RECORD,
  });
}
