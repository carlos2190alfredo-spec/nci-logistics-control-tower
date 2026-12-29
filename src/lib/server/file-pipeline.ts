import { randomUUID } from "node:crypto";
import type { FileStatus, Prisma, ScanVerdict as PrismaScanVerdict } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { getAntivirusProvider, type AntivirusProvider, type ScanResult } from "@/lib/server/antivirus";
import { getStorageBucket, uploadBuffer, getStorageClient } from "@/lib/server/storage";
import { CopyObjectCommand, DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { logger } from "@/lib/server/logger";
import { stripExif } from "@/lib/server/exif-strip";
import { isCdrImageMime, isCdrReleaseEnabled, reencodeImage } from "@/lib/server/image-cdr";

const QUARANTINE_PREFIX = "quarantine/";

/** Dónde queda en cuarentena lo que se publicará en `targetKey`: sirve para no subir dos veces el mismo archivo. */
export function quarantineKeyFor(targetKey: string) {
  return `${QUARANTINE_PREFIX}${targetKey}`;
}

/** Dependencias inyectables (pruebas). En producción se usa el antivirus configurado y `process.env`. */
export type PipelineDeps = { antivirus?: AntivirusProvider; env?: Record<string, string | undefined> };

/** Texto del veredicto cuando una imagen se libera por reconstrucción y no por el antivirus (ADR-054). */
export const CDR_RELEASE_DETAIL = "CDR: imagen reconstruida; antivirus no disponible (ADR-054)";

export class FilePipelineError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export type UploadInput = {
  tenantId: string;
  tripId?: string;
  proofId?: string;
  containerId?: string;
  hazmatShipmentId?: string;
  uploadedById?: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  targetKey: string;
  /**
   * Comprobación que corre en la MISMA transacción que registra el archivo (p. ej. un tope de fotos con la fila
   * bloqueada). Si falla, no queda nada guardado.
   */
  guard?: (tx: Prisma.TransactionClient) => Promise<void>;
};

export async function quarantineUpload(input: UploadInput): Promise<{ fileAttachmentId: string; sizeBytes: number }> {
  const id = randomUUID();
  const quarantineKey = quarantineKeyFor(input.targetKey);

  const cleanBuffer = input.mimeType === "image/jpeg" ? stripExif(input.buffer) : input.buffer;

  await uploadBuffer({
    objectKey: quarantineKey,
    body: cleanBuffer,
    contentType: input.mimeType,
    contentDisposition: `attachment; filename="${input.filename}"`,
  });

  const db = getDb();
  const data = {
    id,
    tenantId: input.tenantId,
    tripId: input.tripId,
    proofId: input.proofId,
    containerId: input.containerId,
    hazmatShipmentId: input.hazmatShipmentId,
    uploadedById: input.uploadedById,
    filename: input.filename,
    mimeType: input.mimeType,
    sizeBytes: cleanBuffer.length,
    status: "QUARANTINE" as const,
    bucket: getStorageBucket(),
    quarantineKey,
  };
  const { guard } = input;
  let attachment: { id: string };
  if (!guard) {
    attachment = await db.fileAttachment.create({ data, select: { id: true } });
  } else {
    try {
      attachment = await db.$transaction(async (tx) => {
        await guard(tx);
        return tx.fileAttachment.create({ data, select: { id: true } });
      });
    } catch (error) {
      await getStorageClient()
        .send(new DeleteObjectCommand({ Bucket: getStorageBucket(), Key: quarantineKey }))
        .catch(() => undefined);
      throw error;
    }
  }

  logger.info("file quarantined", {
    fileAttachmentId: attachment.id,
    tenantId: input.tenantId,
    filename: input.filename,
    sizeBytes: input.buffer.length,
  });

  return { fileAttachmentId: attachment.id, sizeBytes: cleanBuffer.length };
}

export async function scanFile(fileAttachmentId: string, deps: PipelineDeps = {}): Promise<ScanResult> {
  const db = getDb();
  const attachment = await db.fileAttachment.findUniqueOrThrow({
    where: { id: fileAttachmentId },
  });

  if (attachment.status !== "QUARANTINE" && attachment.status !== "PENDING_SCAN") {
    throw new FilePipelineError("INVALID_STATE", `Cannot scan file in status ${attachment.status}`);
  }

  // El proveedor se resuelve ANTES de marcar SCANNING: si la configuracion es invalida
  // (p. ej. ANTIVIRUS_URL sin ANTIVIRUS_TOKEN) el archivo queda como estaba y no atascado.
  const av = deps.antivirus ?? getAntivirusProvider();

  // Transición condicionada al estado leído: si otro proceso (otra corrida del cron, la subida original) ya tomó el
  // archivo, este se retira en vez de pisarlo y dejar atascado un archivo ya publicado.
  const claimed = await db.fileAttachment.updateMany({
    where: { id: fileAttachmentId, status: { in: ["QUARANTINE", "PENDING_SCAN"] } },
    data: { status: "SCANNING" },
  });
  if (claimed.count !== 1) {
    throw new FilePipelineError("INVALID_STATE", "File was taken by another process");
  }

  const isAvailable = await av.ping().catch(() => false);
  if (!isAvailable) {
    // ADR-054: con el interruptor encendido, una IMAGEN se libera reconstruyéndola; todo lo demás (PDF) sigue
    // fail closed. Con el interruptor apagado el comportamiento es el de ADR-011.
    if (isCdrReleaseEnabled(deps.env ?? process.env) && isCdrImageMime(attachment.mimeType)) {
      return releaseImageByCdr(attachment);
    }
    await db.fileAttachment.updateMany({
      where: { id: fileAttachmentId, status: "SCANNING" },
      data: { status: "PENDING_SCAN" },
    });
    throw new FilePipelineError("AV_UNAVAILABLE", "ClamAV is not available — fail closed");
  }

  // Cualquier fallo tras marcar SCANNING (lectura de S3, gateway, DB) deja el archivo en
  // PENDING_SCAN para que el cron de mantenimiento lo reintente; si no, quedaria en SCANNING
  // para siempre porque `scanFile` solo acepta QUARANTINE o PENDING_SCAN.
  let result: ScanResult;
  let durationMs: number;
  try {
    const buffer = await readQuarantined(attachment);

    const startMs = Date.now();
    result = await av.scan(buffer);
    durationMs = Date.now() - startMs;

    const verdictMap: Record<string, PrismaScanVerdict> = {
      CLEAN: "CLEAN",
      INFECTED: "INFECTED",
      ERROR: "ERROR",
    };

    const prismaVerdict = verdictMap[result.verdict] ?? "ERROR";

    await db.$transaction(async (tx) => {
      await tx.fileScanEvent.create({
        data: {
          fileAttachmentId,
          verdict: prismaVerdict,
          detail: result.detail,
          durationMs,
        },
      });

      const newStatus: FileStatus =
        result.verdict === "CLEAN" ? "CLEAN" : result.verdict === "INFECTED" ? "INFECTED" : "PENDING_SCAN";

      const written = await tx.fileAttachment.updateMany({
        where: { id: fileAttachmentId, status: "SCANNING" },
        data: {
          status: newStatus,
          scanVerdict: prismaVerdict,
          scanDetail: result.detail,
          scannedAt: new Date(),
        },
      });
      if (written.count !== 1) {
        throw new FilePipelineError("INVALID_STATE", "File changed state during scan");
      }
    });
  } catch (error) {
    await db.fileAttachment
      .updateMany({ where: { id: fileAttachmentId, status: "SCANNING" }, data: { status: "PENDING_SCAN" } })
      .catch(() => undefined);
    throw error;
  }

  logger.info("file scan complete", {
    fileAttachmentId,
    verdict: result.verdict,
    durationMs,
  });

  return result;
}

async function readQuarantined(attachment: { bucket: string; quarantineKey: string }): Promise<Buffer> {
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  const response = await getStorageClient().send(
    new GetObjectCommand({ Bucket: attachment.bucket, Key: attachment.quarantineKey }),
  );
  const bodyBytes = await response.Body?.transformToByteArray();
  if (!bodyBytes) {
    throw new FilePipelineError("STORAGE_ERROR", "Failed to read quarantined file");
  }
  return Buffer.from(bodyBytes);
}

/**
 * Libera una imagen sin antivirus (ADR-054). El archivo de cuarentena se vuelve a reconstruir AQUÍ, en el punto de
 * liberación, aunque ya se hubiera reconstruido al subirlo: así lo que se publica es siempre salida de sharp, también
 * para archivos subidos antes de este cambio o en un servidor donde sharp no cargó. Se reemplaza el objeto de
 * cuarentena por la versión reconstruida y se deja constancia en `file_scan_events` (veredicto CLEAN con el motivo y
 * el motor). Si la imagen no se puede reconstruir, el archivo vuelve a PENDING_SCAN y no se publica.
 */
async function releaseImageByCdr(attachment: {
  id: string;
  bucket: string;
  quarantineKey: string;
  mimeType: string;
  filename: string;
}): Promise<ScanResult> {
  const db = getDb();
  const startMs = Date.now();
  try {
    const original = await readQuarantined(attachment);
    const rebuilt = await reencodeImage(original, attachment.mimeType);
    await uploadBuffer({
      objectKey: attachment.quarantineKey,
      body: rebuilt.buffer,
      contentType: rebuilt.mimeType,
      contentDisposition: `attachment; filename="${attachment.filename}"`,
    });
    const durationMs = Date.now() - startMs;

    await db.$transaction(async (tx) => {
      await tx.fileScanEvent.create({
        data: {
          fileAttachmentId: attachment.id,
          verdict: "CLEAN",
          detail: CDR_RELEASE_DETAIL,
          engineVersion: rebuilt.engine,
          durationMs,
        },
      });
      // Condicionada a SCANNING: si otro proceso ya lo movió, no se pisa su estado.
      const updated = await tx.fileAttachment.updateMany({
        where: { id: attachment.id, status: "SCANNING" },
        data: {
          status: "CLEAN",
          scanVerdict: "CLEAN",
          scanDetail: CDR_RELEASE_DETAIL,
          scannedAt: new Date(),
          sizeBytes: rebuilt.buffer.length,
        },
      });
      if (updated.count !== 1) {
        throw new FilePipelineError("INVALID_STATE", "File changed state during CDR release");
      }
    });

    logger.warn("file released by image CDR without antivirus", {
      fileAttachmentId: attachment.id,
      engine: rebuilt.engine,
      durationMs,
    });
    return { verdict: "CLEAN", detail: CDR_RELEASE_DETAIL };
  } catch (error) {
    await db.fileAttachment
      .updateMany({ where: { id: attachment.id, status: "SCANNING" }, data: { status: "PENDING_SCAN" } })
      .catch(() => undefined);
    logger.error("image CDR release failed", {
      fileAttachmentId: attachment.id,
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    if (error instanceof FilePipelineError && error.code === "INVALID_STATE") throw error;
    // Cualquier otro fallo (sharp no cargó, S3, imagen que no se reconstruye) deja el archivo pendiente como si no
    // hubiera antivirus: la subida responde «pendiente» (no 500) y el cron lo reintenta.
    throw new FilePipelineError("CDR_FAILED", error instanceof Error ? error.message.slice(0, 200) : "CDR release failed");
  }
}

export async function promoteFile(fileAttachmentId: string): Promise<{ objectKey: string }> {
  const db = getDb();
  const attachment = await db.fileAttachment.findUniqueOrThrow({
    where: { id: fileAttachmentId },
  });

  if (attachment.status !== "CLEAN") {
    throw new FilePipelineError("INVALID_STATE", `Cannot promote file in status ${attachment.status}`);
  }

  const objectKey = attachment.quarantineKey.replace(QUARANTINE_PREFIX, "");
  const client = getStorageClient();
  const bucket = getStorageBucket();

  try {
    await client.send(
      new CopyObjectCommand({
        Bucket: bucket,
        CopySource: `${bucket}/${attachment.quarantineKey}`,
        Key: objectKey,
      }),
    );
  } catch (error) {
    // CR-04: una corrida anterior pudo copiar y borrar la cuarentena sin llegar a anotarlo. Si el destino existe, se
    // termina de anotar; si no, el fallo es real.
    const promoted = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey })).then(
      () => true,
      () => false,
    );
    if (!promoted) throw error;
  }

  // Primero se anota y después se borra: si la base falla, la cuarentena sigue ahí para el próximo intento.
  await db.fileAttachment.update({
    where: { id: fileAttachmentId },
    data: {
      status: "AVAILABLE",
      objectKey,
      promotedAt: new Date(),
    },
  });

  await client
    .send(new DeleteObjectCommand({ Bucket: bucket, Key: attachment.quarantineKey }))
    .catch((error: unknown) => {
      logger.warn("file quarantine copy not deleted", {
        fileAttachmentId,
        safeMessage: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      });
    });

  logger.info("file promoted", { fileAttachmentId, objectKey });
  return { objectKey };
}

export async function rejectFile(fileAttachmentId: string): Promise<void> {
  const db = getDb();
  const attachment = await db.fileAttachment.findUniqueOrThrow({
    where: { id: fileAttachmentId },
  });

  if (attachment.status !== "INFECTED" && attachment.status !== "CLEAN") {
    throw new FilePipelineError("INVALID_STATE", `Cannot reject file in status ${attachment.status}`);
  }

  const client = getStorageClient();
  await client.send(
    new DeleteObjectCommand({
      Bucket: getStorageBucket(),
      Key: attachment.quarantineKey,
    }),
  );

  await db.fileAttachment.update({
    where: { id: fileAttachmentId },
    data: {
      status: "REJECTED",
      rejectedAt: new Date(),
    },
  });

  logger.info("file rejected", { fileAttachmentId });
}

export async function processUploadThroughPipeline(input: UploadInput, deps: PipelineDeps = {}): Promise<{ fileAttachmentId: string; objectKey: string | null; verdict: string; sizeBytes: number }> {
  const { fileAttachmentId, sizeBytes } = await quarantineUpload(input);

  let scanResult: ScanResult;
  try {
    scanResult = await scanFile(fileAttachmentId, deps);
  } catch (error) {
    if (error instanceof FilePipelineError && (error.code === "AV_UNAVAILABLE" || error.code === "CDR_FAILED")) {
      logger.warn("file stays in quarantine", { fileAttachmentId, reason: error.code });
      return { fileAttachmentId, objectKey: null, verdict: "PENDING", sizeBytes };
    }
    throw error;
  }

  if (scanResult.verdict === "CLEAN") {
    const { objectKey } = await promoteFile(fileAttachmentId);
    // La liberación por reconstrucción reescribe el objeto: el tamaño publicado es el de la fila, no el de la subida.
    const promoted = await getDb().fileAttachment.findUniqueOrThrow({ where: { id: fileAttachmentId }, select: { sizeBytes: true } });
    return { fileAttachmentId, objectKey, verdict: "CLEAN", sizeBytes: promoted.sizeBytes };
  }

  if (scanResult.verdict === "INFECTED") {
    await rejectFile(fileAttachmentId);
    return { fileAttachmentId, objectKey: null, verdict: "INFECTED", sizeBytes };
  }

  return { fileAttachmentId, objectKey: null, verdict: "ERROR", sizeBytes };
}
