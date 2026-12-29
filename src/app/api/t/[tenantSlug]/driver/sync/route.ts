import { NextResponse } from "next/server";
import { getApiTenantPermission } from "@/lib/server/api-tenant";
import { getDb } from "@/lib/server/db";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { processOfflineBatch } from "@/lib/server/offline-sync";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { clientIpFrom, readCappedBody, requireJsonContentType, verifyMutationOrigin } from "@/lib/server/http-security";
import { parseOfflineSyncRequest, type OfflineSyncResponse } from "@/lib/offline/protocol";

const MAX_BODY_BYTES = 512 * 1024;

function errorResponse(code: keyof typeof ErrorCodes, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: ErrorCodes[code], message: errorMessages[ErrorCodes[code]], ...extra }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await context.params;
  // Antes de leer el cuerpo: referencia para corregir el reloj del teléfono (ADR-072).
  const receivedAt = new Date();

  const origin = verifyMutationOrigin(request);
  if (!origin.ok) return errorResponse("ORIGIN_MISMATCH", 403);

  const contentType = requireJsonContentType(request);
  if (!contentType.ok) return errorResponse("INVALID_PAYLOAD", 415);

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) return errorResponse("INVALID_PAYLOAD", 413);

  const access = await getApiTenantPermission(tenantSlug, "tenant.driverApp.use");
  if (!access.ok) return access.response;
  const { user, tenant, membership } = access;

  const rate = await enforceRateLimit({
    scope: "offline.sync",
    key: `${tenant.id}:${user.id}:${clientIpFrom(request)}`,
    limit: 30,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: ErrorCodes.RATE_LIMITED, message: errorMessages.RATE_LIMITED },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  const capped = await readCappedBody(request, MAX_BODY_BYTES);
  if (!capped) return errorResponse("INVALID_PAYLOAD", 413);
  const bodyText = await capped.text();

  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return errorResponse("INVALID_PAYLOAD", 400);
  }

  // Un comando inválido se rechaza SOLO él (ADR-066, COD-06): un 400 para el lote dejaba todos reintentando.
  const parsed = parseOfflineSyncRequest(body);
  if (!parsed) {
    logger.warn("offline sync invalid payload", { tenantSlug, userId: user.id });
    return errorResponse("INVALID_PAYLOAD", 400);
  }
  if (parsed.invalid.length) logger.warn("offline sync invalid commands", { tenantSlug, userId: user.id, count: parsed.invalid.length });

  const driver = await getDb().driver.findFirst({
    where: { tenantId: tenant.id, userId: user.id },
    select: { id: true },
  });

  if (membership.role === "DRIVER" && !driver) {
    return errorResponse("ACCESS_DENIED", 403);
  }
  if (!driver) {
    return errorResponse("ACCESS_DENIED", 403);
  }

  const processed = await processOfflineBatch(
    {
      userId: user.id,
      userName: user.name,
      tenantId: tenant.id,
      tenantSlug,
      driverId: driver.id,
      role: membership.role,
      clock: { sentAt: parsed.sentAt, receivedAt },
    },
    parsed.commands,
  );

  const response: OfflineSyncResponse = {
    schemaVersion: parsed.schemaVersion,
    results: [...processed, ...parsed.invalid],
  };

  const requestId = request.headers.get("x-request-id") ?? "";
  return NextResponse.json(response, {
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(requestId ? { "X-Request-ID": requestId } : {}),
    },
  });
}

export const dynamic = "force-dynamic";
