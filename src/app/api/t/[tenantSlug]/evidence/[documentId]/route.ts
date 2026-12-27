import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { safeFilename, getSignedReadUrl } from "@/lib/server/storage";
import { isEvidenceFileReadable, isOperationsPhotoKey } from "@/lib/domain/proof-evidence";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { clientIpFrom } from "@/lib/server/http-security";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { audit } from "@/lib/server/audit";

export const dynamic = "force-dynamic";

/**
 * Evidencia de entrega para el centro de control (ADR-059): operaciones la mira antes de aprobarla.
 * El tenant sale de la ruta, la sesión y la membresía; solo sirve documentos ligados a una prueba de
 * entrega de ese tenant y las fotos que operaciones adjunta a sus viajes. El portal del cliente usa su propia ruta (`documents/`), con otras reglas.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenantSlug: string; documentId: string }> },
) {
  const { tenantSlug, documentId } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.evidence.view");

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

  const notFound = () => new NextResponse("No encontrado", { status: 404 });
  if (!z.string().uuid().safeParse(documentId).success) return notFound();

  const db = getDb();
  const document = await db.document.findFirst({
    where: { id: documentId, tenantId: tenant.id, tripId: { not: null } },
  });
  // Solo la evidencia de la entrega y las fotos que adjunta operaciones.
  if (!document || (!document.proofId && !isOperationsPhotoKey(document.objectKey))) return notFound();

  const attachment = await db.fileAttachment.findFirst({
    where: { tenantId: tenant.id, objectKey: document.objectKey },
    select: { status: true },
  });
  const readable = isEvidenceFileReadable({
    attachmentStatus: attachment?.status ?? null,
    objectKey: document.objectKey,
    uploadedById: document.uploadedById,
  });
  if (!readable) return new NextResponse("Archivo en proceso de verificación", { status: 403 });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "evidence.view",
    entity: "Document",
    entityId: document.id,
    after: { tripId: document.tripId, filename: document.filename },
  });

  // Las fotos se abren en el navegador; lo demás (PDF) se descarga.
  const disposition = document.mimeType.startsWith("image/") ? "inline" : "attachment";
  const signed = await getSignedReadUrl(document.objectKey, {
    expiresIn: 60,
    contentDisposition: `${disposition}; filename="${safeFilename(document.filename)}"`,
  });
  return NextResponse.redirect(signed, {
    status: 303,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
