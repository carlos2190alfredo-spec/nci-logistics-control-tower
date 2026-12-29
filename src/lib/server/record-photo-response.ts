import { NextResponse } from "next/server";
import { audit } from "@/lib/server/audit";
import { getDb } from "@/lib/server/db";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { clientIpFrom } from "@/lib/server/http-security";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import type { RecordPhotoOwner } from "@/lib/server/record-photo-data";
import { getSignedReadUrl, safeFilename } from "@/lib/server/storage";
import { isUuid } from "@/lib/ids";
import type { TenantRole } from "@/generated/prisma";

const notFound = () => new NextResponse("No encontrado", { status: 404 });

/**
 * Entrega una foto de contenedor o carga. Quien llama ya comprobó permiso y módulo; aquí se exige además que el
 * archivo sea de esa empresa y de ese registro, que sea una imagen y que ya pasara la revisión de seguridad.
 */
export async function recordPhotoResponse(
  request: Request,
  viewer: { tenantId: string; userId: string; role: TenantRole },
  owner: RecordPhotoOwner,
  fileId: string,
): Promise<NextResponse> {
  const rate = await enforceRateLimit({
    scope: "evidence.view",
    key: `${viewer.tenantId}:${viewer.userId}:${clientIpFrom(request)}`,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: ErrorCodes.RATE_LIMITED, message: errorMessages.RATE_LIMITED },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  const ownerId = "containerId" in owner ? owner.containerId : owner.hazmatShipmentId;
  if (!isUuid(ownerId) || !isUuid(fileId)) return notFound();

  const attachment = await getDb().fileAttachment.findFirst({
    where: { id: fileId, tenantId: viewer.tenantId, ...owner, rejectedAt: null },
    select: { status: true, objectKey: true, filename: true, mimeType: true },
  });
  if (!attachment || !attachment.mimeType.startsWith("image/")) return notFound();
  if (attachment.status !== "AVAILABLE" || !attachment.objectKey) {
    return new NextResponse("Archivo en proceso de verificación", { status: 403 });
  }

  const container = "containerId" in owner;
  await audit({
    tenantId: viewer.tenantId,
    actorId: viewer.userId,
    actorRole: viewer.role,
    action: container ? "container.photo.view" : "hazmat.photo.view",
    entity: container ? "Container" : "HazmatShipment",
    entityId: ownerId,
    after: { fileAttachmentId: fileId, filename: attachment.filename },
  });

  const signed = await getSignedReadUrl(attachment.objectKey, {
    expiresIn: 60,
    contentDisposition: `inline; filename="${safeFilename(attachment.filename)}"`,
  });
  return NextResponse.redirect(signed, {
    status: 303,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
