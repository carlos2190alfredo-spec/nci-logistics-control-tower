import type { DocumentVisibility, FileStatus, Prisma } from "@/generated/prisma";

/**
 * La evidencia que sube el conductor (fotos, archivos) nace INTERNAL: operaciones
 * la revisa antes de que el cliente la vea. Solo `approveProofAction` la publica
 * (junto con el POD) y `rejectProofAction` la devuelve a INTERNAL.
 */
export const EVIDENCE_DOCUMENT_VISIBILITY: DocumentVisibility = "INTERNAL";

/** Tipo del POD generado por el servidor. */
export const POD_MIME_TYPE = "application/pdf";

/**
 * El POD se distingue de la evidencia del conductor por su clave de objeto
 * (`tenants/<slug>/trips/<ref>/pod/...`), NO por el MIME: el conductor tambien puede
 * subir PDFs como evidencia y esos deben publicarse al aprobar.
 */
export const POD_OBJECT_KEY_SEGMENT = "/pod/";

export function isPodObjectKey(objectKey: string): boolean {
  // Sin el prefijo de la empresa: una llamada «pod» no convierte sus evidencias en POD (CR-05). El resto de la clave
  // no se exige, para no dejar fuera un POD guardado con otra disposición.
  return objectKey.replace(/^tenants?\/[^/]+/, "").includes(POD_OBJECT_KEY_SEGMENT);
}

/** Fotos que operaciones adjunta a un viaje: `tenants/<slug>/trips/<ref>/operations/...`. */
export const OPERATIONS_OBJECT_KEY_SEGMENT = "/operations/";

export function isOperationsPhotoKey(objectKey: string): boolean {
  // Se exige la posición exacta: una empresa llamada «operations» no convierte sus evidencias en estas (CR-05).
  return /^tenants\/[^/]+\/trips\/[^/]+\/operations\/[^/]+$/.test(objectKey);
}

type EvidenceDocumentRow = {
  id: string;
  proofId: string | null;
  objectKey: string;
  visibility: DocumentVisibility;
};

/**
 * Ids de los documentos de evidencia de la prueba que pasan a CUSTOMER_VISIBLE
 * al aprobarla: los INTERNAL ligados a ella (PDF o imagen), excluido el POD. No toca los de
 * otras pruebas, los ya visibles ni los DRIVER_VISIBLE.
 */
export function evidenceDocumentIdsToPublish(documents: readonly EvidenceDocumentRow[], proofId: string): string[] {
  return documents
    .filter(
      (document) =>
        document.proofId === proofId &&
        !isPodObjectKey(document.objectKey) &&
        document.visibility === EVIDENCE_DOCUMENT_VISIBILITY,
    )
    .map((document) => document.id);
}

/**
 * Filtro de lectura de documentos para el portal del cliente: solo los
 * CUSTOMER_VISIBLE de su propia cuenta y tenant y, si estan ligados a una
 * prueba de entrega, unicamente cuando operaciones ya la aprobo. Defensa en
 * profundidad: aunque una fila quedara CUSTOMER_VISIBLE por error, la evidencia
 * pendiente o rechazada no se sirve.
 */
export function customerReadableDocumentWhere(input: {
  tenantId: string;
  customerAccountId: string;
}): Prisma.DocumentWhereInput {
  return {
    tenantId: input.tenantId,
    customerAccountId: input.customerAccountId,
    visibility: "CUSTOMER_VISIBLE",
    OR: [{ proofId: null }, { proof: { is: { status: "APPROVED" } } }],
  };
}

/**
 * Si el centro de control puede abrir el archivo de un documento de la prueba (ADR-059). Falla cerrado:
 * con `FileAttachment`, solo AVAILABLE; sin él, solo el POD que genera el servidor o filas heredadas sin
 * autor (ADR-013, misma regla que el portal).
 */
export function isEvidenceFileReadable(input: {
  attachmentStatus: FileStatus | null;
  objectKey: string;
  uploadedById: string | null;
}): boolean {
  if (input.attachmentStatus) return input.attachmentStatus === "AVAILABLE";
  return isPodObjectKey(input.objectKey) || input.uploadedById === null;
}

type ProofPhotoDocument = {
  id: string;
  proofId: string | null;
  objectKey: string;
  mimeType: string;
  uploadedById: string | null;
};

type ProofPhotoAttachment = {
  proofId: string | null;
  objectKey: string | null;
  mimeType: string;
  status: FileStatus;
  rejectedAt: Date | null;
};

const isImage = (mimeType: string) => mimeType.startsWith("image/");

/**
 * Fotos de la entrega que operaciones puede abrir (COD-09, ADR-077): imágenes ligadas a la prueba que la ruta de
 * evidencia entrega. Un PDF no es una foto, y la firma tampoco.
 */
export function releasedProofPhotoIds(
  proofId: string,
  documents: readonly ProofPhotoDocument[],
  attachments: readonly ProofPhotoAttachment[],
): string[] {
  const statusByKey = new Map(attachments.map((file) => [file.objectKey, file.status]));
  return documents
    .filter(
      (document) =>
        document.proofId === proofId &&
        isImage(document.mimeType) &&
        !isPodObjectKey(document.objectKey) &&
        isEvidenceFileReadable({
          attachmentStatus: statusByKey.get(document.objectKey) ?? null,
          objectKey: document.objectKey,
          uploadedById: document.uploadedById,
        }),
    )
    .map((document) => document.id);
}

/** Estados de una foto que todavía puede terminar liberándose sola. */
const STILL_UNDER_REVIEW: readonly FileStatus[] = ["QUARANTINE", "PENDING_SCAN", "SCANNING", "CLEAN"];

export const PROOF_PHOTO_PENDING_MESSAGE =
  "Todavía no se puede aprobar: la foto de la entrega sigue en revisión de seguridad. Espere unos minutos y recargue la página. Si no se libera, rechace la evidencia y pida otra foto.";
export const PROOF_PHOTO_MISSING_MESSAGE =
  "No se puede aprobar: la entrega no tiene ninguna foto que se pueda abrir (un PDF no cuenta como foto). Rechace la evidencia e indique al conductor que la envíe de nuevo con una foto.";

/** Por qué esta evidencia no se puede aprobar todavía, o `null` si tiene al menos una foto liberada. */
export function proofApprovalBlock(
  proofId: string,
  documents: readonly ProofPhotoDocument[],
  attachments: readonly ProofPhotoAttachment[],
): string | null {
  if (releasedProofPhotoIds(proofId, documents, attachments).length > 0) return null;
  const waiting = attachments.some(
    (file) => file.proofId === proofId && isImage(file.mimeType) && !file.rejectedAt && STILL_UNDER_REVIEW.includes(file.status),
  );
  return waiting ? PROOF_PHOTO_PENDING_MESSAGE : PROOF_PHOTO_MISSING_MESSAGE;
}
