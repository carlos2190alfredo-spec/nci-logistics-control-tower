"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma";
import { isPhotoKind, MAX_PHOTOS_PER_RECORD, photoFilename, type PhotoRecordType } from "@/lib/domain/record-photos";
import { isUuid, toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { processUploadThroughPipeline } from "@/lib/server/file-pipeline";
import { requireModuleEnabled } from "@/lib/server/modules";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { UploadRejectedError, validateUploadedFile } from "@/lib/server/storage";

const PHOTO_ONLY = "Solo se pueden adjuntar fotos (JPG, PNG o WebP).";

class TooManyPhotos extends Error {}

/** Fotos de un contenedor (EIR, albarán): quien lo gestiona. */
export async function uploadContainerPhotoAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await requireTenantPermission(tenantSlug, "tenant.containers.manage");
  await requireModuleEnabled(auth.tenant.id, "containers");
  const id = toRecordId(formData.get("recordId"));
  const record = isUuid(id)
    ? await getDb().container.findFirst({ where: { id, tenantId: auth.tenant.id }, select: { id: true, reference: true, status: true } })
    : null;
  if (!record) return actionError("El contenedor no existe en su empresa.");
  if (record.status === "CANCELADO") return actionError("El contenedor está cancelado: no admite fotos nuevas.");
  return savePhoto("container", record, auth, formData);
}

/** Fotos de una carga peligrosa (hoja de seguridad): quien la gestiona. */
export async function uploadHazmatPhotoAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await requireTenantPermission(tenantSlug, "tenant.hazmat.manage");
  await requireModuleEnabled(auth.tenant.id, "hazmat");
  const id = toRecordId(formData.get("recordId"));
  const record = isUuid(id)
    ? await getDb().hazmatShipment.findFirst({ where: { id, tenantId: auth.tenant.id }, select: { id: true, reference: true, status: true } })
    : null;
  if (!record) return actionError("La carga no existe en su empresa.");
  if (record.status === "CANCELADA") return actionError("La carga está cancelada: no admite fotos nuevas.");
  return savePhoto("hazmat", record, auth, formData);
}

type Auth = Awaited<ReturnType<typeof requireTenantPermission>>;

/**
 * Mismo circuito que las demás fotos: límite de velocidad, solo imágenes, contenido comprobado, cuarentena y
 * reconstrucción. El archivo queda sin ligar a ningún viaje ni documento: el portal del cliente no lo ve.
 */
async function savePhoto(
  type: PhotoRecordType,
  record: { id: string },
  { user, tenant, membership }: Auth,
  formData: FormData,
): Promise<ActionResult> {
  const limit = await enforceRateLimit({ scope: "attachment.upload", key: `${tenant.id}:${user.id}`, limit: 20, windowSeconds: 60 });
  if (!limit.allowed) return actionError("Demasiadas fotos seguidas. Espere un minuto e intente de nuevo.");

  const kind = String(formData.get("kind") ?? "");
  if (!isPhotoKind(type, kind)) return actionError("Elija qué es la foto.", { fieldErrors: { kind: "Elija una opción." } });
  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) return actionError("Elija una foto.");
  // Los PDF se quedan en cuarentena: aquí ni se reciben. El contenido real lo comprueba `validateUploadedFile`.
  if (!file.type.startsWith("image/")) return actionError(PHOTO_ONLY);

  let validated: Awaited<ReturnType<typeof validateUploadedFile>>;
  try {
    validated = await validateUploadedFile(file);
  } catch (error) {
    if (error instanceof UploadRejectedError) return actionError(error.message);
    throw error;
  }

  const owner = type === "container" ? { containerId: record.id } : { hazmatShipmentId: record.id };
  const filename = photoFilename(kind, validated.filename);
  const folder = type === "container" ? "containers" : "hazmat";
  let result: Awaited<ReturnType<typeof processUploadThroughPipeline>>;
  try {
    result = await processUploadThroughPipeline({
      tenantId: tenant.id,
      ...owner,
      uploadedById: user.id,
      filename,
      mimeType: validated.mimeType,
      buffer: validated.buffer,
      targetKey: `tenants/${tenant.slug}/${folder}/${record.id}/${Date.now()}-${randomUUID().slice(0, 8)}-${filename}`,
      guard: (tx) => assertRoomForPhoto(tx, tenant.id, type, record.id),
    });
  } catch (error) {
    if (error instanceof TooManyPhotos) {
      return actionError(`Ya hay ${MAX_PHOTOS_PER_RECORD} fotos, que es el máximo.`);
    }
    throw error;
  }
  if (result.verdict === "INFECTED") return actionError("El antivirus bloqueó el archivo. Tome otra foto.");

  await getDb().$transaction((tx) =>
    audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: type === "container" ? "container.photo.upload" : "hazmat.photo.upload",
      entity: type === "container" ? "Container" : "HazmatShipment",
      entityId: record.id,
      after: { fileAttachmentId: result.fileAttachmentId, filename, verdict: result.verdict },
    }, tx),
  );

  revalidatePath(`/t/${tenant.slug}/${folder}/${record.id}`);
  return actionOk(result.objectKey ? "Foto adjuntada." : "Foto recibida: se podrá ver cuando termine la revisión de seguridad.");
}

/** Con la fila del registro bloqueada, dos subidas a la vez no pueden pasarse del tope. */
async function assertRoomForPhoto(tx: Prisma.TransactionClient, tenantId: string, type: PhotoRecordType, id: string) {
  if (type === "container") {
    await tx.$queryRaw`SELECT id FROM containers WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT id FROM hazmat_shipments WHERE id = ${id}::uuid AND tenant_id = ${tenantId}::uuid FOR UPDATE`;
  }
  const owner = type === "container" ? { containerId: id } : { hazmatShipmentId: id };
  const stored = await tx.fileAttachment.count({ where: { tenantId, ...owner, rejectedAt: null, status: { not: "REJECTED" } } });
  if (stored >= MAX_PHOTOS_PER_RECORD) throw new TooManyPhotos();
}
