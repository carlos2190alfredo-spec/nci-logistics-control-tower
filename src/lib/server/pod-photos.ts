/**
 * Fotos de la entrega que van dentro del comprobante. Solo las que la aprobación publica al cliente y que pasaron la
 * revisión de seguridad; reducidas, para que el PDF se pueda enviar por correo.
 */
import type { Document, FileAttachment, ProofOfDelivery } from "@/generated/prisma";
import { isPodObjectKey } from "@/lib/domain/proof-evidence";
import { isCdrImageMime, toDocumentJpeg } from "@/lib/server/image-cdr";
import { logger } from "@/lib/server/logger";
import { readObject } from "@/lib/server/storage";

export const POD_MAX_PHOTOS = 6;
export const POD_PHOTO_MAX_SIDE_PX = 1200;

type Source = { id: string; proof: ProofOfDelivery | null; documents: Document[]; fileAttachments: FileAttachment[] };

export type PodPhotos = {
  /** Data URL JPEG: la versión `standalone` de pdfkit no reconoce un Buffer de Node. */
  images: string[];
  /** Fotos que correspondían pero no caben en el comprobante. */
  omitted: number;
  /** Fotos que correspondían y no se pudieron leer. */
  unreadable: number;
};

/** Aprobada (visible para el cliente), ligada a esta entrega y con su archivo liberado y sin rechazo. */
export function podPhotoDocuments(trip: Omit<Source, "id">): Document[] {
  const proofId = trip.proof?.id;
  if (!proofId) return [];
  const clean = new Set(
    trip.fileAttachments.filter((file) => file.status === "AVAILABLE" && !file.rejectedAt).map((file) => file.objectKey),
  );
  return trip.documents
    .filter(
      (document) =>
        document.proofId === proofId &&
        document.visibility === "CUSTOMER_VISIBLE" &&
        isCdrImageMime(document.mimeType) &&
        !isPodObjectKey(document.objectKey) &&
        clean.has(document.objectKey),
    )
    .sort((a, b) => Number(a.createdAt) - Number(b.createdAt) || a.id.localeCompare(b.id));
}

/** Una foto que no se pueda leer no detiene el comprobante: se cuenta y se sigue. */
export async function loadPodPhotos(trip: Source): Promise<PodPhotos> {
  const documents = podPhotoDocuments(trip);
  const images: string[] = [];
  let unreadable = 0;
  // Una por una: varias fotos grandes a la vez ocuparían demasiada memoria en la aprobación.
  for (const document of documents.slice(0, POD_MAX_PHOTOS)) {
    try {
      const jpeg = await toDocumentJpeg(await readObject(document.objectKey), document.mimeType, POD_PHOTO_MAX_SIDE_PX);
      images.push(`data:image/jpeg;base64,${jpeg.toString("base64")}`);
    } catch (error) {
      unreadable += 1;
      logger.warn("proof photo embed failed", { tripId: trip.id, error: error instanceof Error ? error.message : "unknown" });
    }
  }
  return { images, omitted: Math.max(0, documents.length - POD_MAX_PHOTOS), unreadable };
}
