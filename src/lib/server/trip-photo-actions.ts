"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { EVIDENCE_DOCUMENT_VISIBILITY, OPERATIONS_OBJECT_KEY_SEGMENT } from "@/lib/domain/proof-evidence";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { processUploadThroughPipeline } from "@/lib/server/file-pipeline";
import { assertWithinPlanLimit, PlanLimitError } from "@/lib/server/plan-limits";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getStorageBucket, UploadRejectedError, validateUploadedFile } from "@/lib/server/storage";

const PHOTO_ONLY = "Solo se pueden adjuntar fotos (JPG, PNG o WebP).";

/**
 * Foto que operaciones adjunta a un viaje (albarán, BL). Pasa por la misma tubería que las del conductor (cuarentena y
 * reconstrucción de imágenes). Nace interna y sin ligar a la prueba de entrega: el cliente no la ve.
 */
export async function uploadTripPhotoAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.trips.attach");

  const limit = await enforceRateLimit({ scope: "attachment.upload", key: `${tenant.id}:${user.id}`, limit: 20, windowSeconds: 60 });
  if (!limit.allowed) return actionError("Demasiadas fotos seguidas. Espere un minuto e intente de nuevo.");

  const db = getDb();
  const trip = await db.trip.findFirst({
    where: { id: toRecordId(formData.get("tripId")), tenantId: tenant.id },
    select: { id: true, reference: true, customerAccountId: true, status: true },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");
  if (trip.status === "CANCELLED") return actionError("El viaje está cancelado: no admite fotos nuevas.");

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
  const { filename, buffer, mimeType } = validated;
  // Tope de documentos del plan (ADR-086): solo para lo que sube la oficina, y antes de guardar el archivo. Dos
  // subidas a la vez con un solo cupo pueden pasar ambas: es preferible a dejar un archivo guardado sin documento.
  try {
    await db.$transaction((tx) => assertWithinPlanLimit(tx, { tenantId: tenant.id, resource: "documents", adding: 1 }));
  } catch (error) {
    if (!(error instanceof PlanLimitError)) throw error;
    return actionError(`No se adjuntó la foto. ${error.message} Las fotos del conductor y los comprobantes de entrega se siguen guardando.`);
  }
  const targetKey = `tenants/${tenant.slug}/trips/${trip.reference}${OPERATIONS_OBJECT_KEY_SEGMENT}${Date.now()}-${randomUUID().slice(0, 8)}-${filename}`;
  const result = await processUploadThroughPipeline({
    tenantId: tenant.id,
    tripId: trip.id,
    uploadedById: user.id,
    filename,
    mimeType,
    buffer,
    targetKey,
  });
  if (result.verdict === "INFECTED") return actionError("El antivirus bloqueó el archivo. Tome otra foto.");

  await db.$transaction(async (tx) => {
    // Si sigue en cuarentena, el documento lo crea la revisión de mantenimiento cuando la libere.
    if (result.objectKey) {
      await tx.document.create({
        data: {
          tenantId: tenant.id,
          customerAccountId: trip.customerAccountId,
          tripId: trip.id,
          filename,
          mimeType,
          sizeBytes: result.sizeBytes,
          bucket: getStorageBucket(),
          objectKey: result.objectKey,
          visibility: EVIDENCE_DOCUMENT_VISIBILITY,
          uploadedById: user.id,
        },
      });
    }
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.photo.upload",
      entity: "Trip",
      entityId: trip.id,
      after: { fileAttachmentId: result.fileAttachmentId, filename, verdict: result.verdict },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk(result.objectKey ? "Foto adjuntada al viaje." : "Foto recibida: aparecerá en el viaje cuando termine la revisión de seguridad.");
}
