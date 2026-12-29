import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiTenantPermission } from "@/lib/server/api-tenant";
import { processQueuedDelivery } from "@/lib/server/delivery-sync";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { clientIpFrom, readCappedBody, verifyMutationOrigin } from "@/lib/server/http-security";
import { logger } from "@/lib/server/logger";
import { readDeliveryForm } from "@/lib/server/proof-submission";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { MAX_UPLOAD_FILE_BYTES } from "@/lib/server/storage";

/** El archivo (3 MB), la firma en base64 (400 KB de PNG) y los demás campos. */
const MAX_REQUEST_BYTES = MAX_UPLOAD_FILE_BYTES + 640 * 1024;
const MAX_PHOTO_IDS = 50;

function errorJson(code: keyof typeof ErrorCodes, status: number) {
  return NextResponse.json({ error: ErrorCodes[code], message: errorMessages[ErrorCodes[code]] }, { status });
}

/**
 * POST /api/t/[tenantSlug]/driver/delivery — la entrega que el teléfono guardó (ADR-093).
 * Mismo permiso y mismas comprobaciones que `submitProofAction`. Un 200 lleva la respuesta de negocio
 * (`ACCEPTED`, `DUPLICATE`, `REJECTED` con su motivo o `BUSY`); cualquier otra cosa se reintenta o pide sesión.
 * `capturedBy` es quien la guardó en el teléfono: solo sirve para no atribuirla a otra sesión, nunca para autorizar.
 */
export async function POST(request: Request, context: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await context.params;
  const receivedAt = new Date();

  if (!verifyMutationOrigin(request).ok) return errorJson("ORIGIN_MISMATCH", 403);
  // Si declara que se pasa, no se mira nada más.
  if (Number(request.headers.get("content-length") ?? "0") > MAX_REQUEST_BYTES) return errorJson("UPLOAD_REJECTED", 413);

  const access = await getApiTenantPermission(tenantSlug, "tenant.evidence.submit");
  if (!access.ok) return access.response;
  const { user, tenant, membership } = access;

  const rate = await enforceRateLimit({
    scope: "delivery.submit",
    key: `${tenant.id}:${user.id}:${clientIpFrom(request)}`,
    limit: 20,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: ErrorCodes.RATE_LIMITED, message: errorMessages.RATE_LIMITED },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let formData: FormData;
  try {
    // La cabecera de tamaño puede faltar: se lee con tope.
    const body = await readCappedBody(request, MAX_REQUEST_BYTES);
    if (!body) return errorJson("UPLOAD_REJECTED", 413);
    formData = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return errorJson("INVALID_PAYLOAD", 400);
  }
  // La clave forma parte del nombre del archivo: solo se acepta un UUID.
  const key = z.string().uuid().safeParse(formData.get("idempotencyKey"));
  if (!key.success) return errorJson("INVALID_PAYLOAD", 400);
  // En el mismo teléfono pudo entrar otra persona: lo capturado no se firma con su sesión.
  if (formData.get("capturedBy") !== user.id) return errorJson("SESSION_MISMATCH", 409);

  try {
    const input = readDeliveryForm(formData);
    const result = await processQueuedDelivery(
      { tenant: { id: tenant.id, slug: tenant.slug }, userId: user.id, role: membership.role },
      {
        ...input,
        availablePhotoIds: input.availablePhotoIds.slice(0, MAX_PHOTO_IDS),
        idempotencyKey: key.data,
        capturedAt: Number(formData.get("capturedAt") ?? Number.NaN),
        deviceNow: Number(formData.get("deviceNow") ?? Number.NaN),
      },
      receivedAt,
    );
    if (result.status === "ACCEPTED" || result.status === "DUPLICATE") {
      revalidatePath(`/t/${tenantSlug}`, "layout");
      revalidatePath(`/t/${tenantSlug}/driver`);
      revalidatePath(`/t/${tenantSlug}/portal`);
    }
    return NextResponse.json(result);
  } catch (error) {
    logger.error("queued delivery failed", { tenantSlug, userId: user.id, error: error instanceof Error ? error.message : "unknown" });
    return errorJson("SYNC_RETRYABLE", 500);
  }
}
