import { NextResponse } from "next/server";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { clientIpFrom } from "@/lib/server/http-security";
import { isModuleEnabled } from "@/lib/server/modules";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getSignedReadUrl, safeFilename } from "@/lib/server/storage";
import { isUuid } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Foto de un documento de cumplimiento. La ve quien puede ver el documento; el tenant sale de la ruta, la sesión y la
 * membresía, y el archivo solo se entrega si es de esa empresa y ya pasó la revisión de seguridad.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenantSlug: string; documentId: string }> },
) {
  const { tenantSlug, documentId } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.compliance.view");
  const notFound = () => new NextResponse("No encontrado", { status: 404 });
  if (!(await isModuleEnabled(tenant.id, "compliance"))) return notFound();

  const rate = await enforceRateLimit({
    scope: "evidence.view",
    key: `${tenant.id}:${user.id}:${clientIpFrom(request)}`,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: ErrorCodes.RATE_LIMITED, message: errorMessages.RATE_LIMITED },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }
  if (!isUuid(documentId)) return notFound();

  const db = getDb();
  const document = await db.complianceDocument.findFirst({
    where: { id: documentId, tenantId: tenant.id },
    select: { id: true, fileAttachmentId: true },
  });
  if (!document?.fileAttachmentId) return notFound();
  const attachment = await db.fileAttachment.findFirst({
    where: { id: document.fileAttachmentId, tenantId: tenant.id },
    select: { status: true, objectKey: true, filename: true, mimeType: true },
  });
  if (!attachment || !attachment.mimeType.startsWith("image/")) return notFound();
  if (attachment.status !== "AVAILABLE" || !attachment.objectKey) {
    return new NextResponse("Archivo en proceso de verificación", { status: 403 });
  }

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "compliance.document.photo_view",
    entity: "ComplianceDocument",
    entityId: document.id,
    after: { filename: attachment.filename },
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
