/**
 * Qué hacer con un recibo de subida que ya existe para la misma clave de idempotencia (COD-05).
 *
 * Antes un recibo `FAILED` (S3 o la base fallaron un instante) respondía `DUPLICATE` sin adjunto y el cliente lo daba
 * por subido: la foto no llegaba nunca. Un recibo atascado en `PROCESSING` (función cortada a mitad) tampoco se
 * resolvía. Ahora ambos se reprocesan con el archivo del reintento.
 */
export const RECEIPT_STALE_MS = 5 * 60 * 1000;

export type ExistingReceipt = {
  status: string;
  fileAttachmentId: string | null;
  createdAt: Date;
};

export type ReceiptDecision =
  /** Ya se procesó bien: devolver el adjunto. */
  | "REPLAY"
  /** Otra petición lo está procesando ahora mismo. */
  | "IN_PROGRESS"
  /** Falló o se atascó: reprocesar con este archivo. */
  | "RETRY"
  /** Resultado definitivo distinto de éxito (rechazado por antivirus, en revisión): devolverlo tal cual. */
  | "FINAL";

export function decideExistingReceipt(
  receipt: ExistingReceipt,
  now: Date = new Date(),
): ReceiptDecision {
  if (receipt.status === "COMPLETE")
    return receipt.fileAttachmentId ? "REPLAY" : "RETRY";
  if (receipt.status === "FAILED") return "RETRY";
  if (receipt.status === "PROCESSING") {
    return now.getTime() - receipt.createdAt.getTime() >= RECEIPT_STALE_MS
      ? "RETRY"
      : "IN_PROGRESS";
  }
  return "FINAL";
}
