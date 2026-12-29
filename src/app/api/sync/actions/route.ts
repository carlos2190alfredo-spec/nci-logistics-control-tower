import { NextResponse } from "next/server";
import { getApiSessionUser, resolveTenantAccess } from "@/lib/server/auth";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import {
  clientIpFrom,
  readCappedBody,
  requireJsonContentType,
  verifyMutationOrigin,
} from "@/lib/server/http-security";
import {
  parseSyncActionRequest,
  SYNC_ACTION_SCHEMA_VERSION,
  type SyncActionResponse,
} from "@/lib/offline/generic-protocol";
import { processSyncActionBatch } from "@/lib/server/sync-actions/processor";

const MAX_BODY_BYTES = 512 * 1024;

function errorResponse(code: keyof typeof ErrorCodes, status: number) {
  return NextResponse.json(
    { error: ErrorCodes[code], message: errorMessages[ErrorCodes[code]] },
    { status },
  );
}

/**
 * Endpoint universal para sincronizar acciones genéricas offline.
 * A diferencia de `/api/t/[slug]/driver/sync`, este acepta cualquier tenantSlug
 * dentro del payload (validado contra la membresía del usuario) y es accesible
 * por cualquier rol tenant autenticado.
 *
 * Todas las acciones despachadas pasan por `SYNC_ACTION_REGISTRY` (whitelist).
 * Idempotencia via `SyncActionReceipt.tenantId_userId_idempotencyKey` UNIQUE.
 */
export async function POST(request: Request) {
  const origin = verifyMutationOrigin(request);
  if (!origin.ok) return errorResponse("ORIGIN_MISMATCH", 403);

  const contentType = requireJsonContentType(request);
  if (!contentType.ok) return errorResponse("INVALID_PAYLOAD", 415);

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) return errorResponse("INVALID_PAYLOAD", 413);

  // Endpoint JSON: sin sesion completa responde 401 (el cliente offline lo
  // interpreta como sesion caducada) en vez de la redireccion HTML a /login.
  const user = await getApiSessionUser();
  if (!user) return errorResponse("AUTH_REQUIRED", 401);

  const rate = await enforceRateLimit({
    scope: "sync.actions",
    key: `${user.id}:${clientIpFrom(request)}`,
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

  const parsed = parseSyncActionRequest(body);
  // Sin ninguna acción válida no hay tenant que comprobar: se rechaza el lote entero solo si el sobre está mal.
  if (!parsed) {
    logger.warn("generic sync invalid payload", { userId: user.id });
    return errorResponse("INVALID_PAYLOAD", 400);
  }
  if (parsed.invalid.length) logger.warn("generic sync invalid actions", { userId: user.id, count: parsed.invalid.length });
  if (parsed.actions.length === 0) {
    return NextResponse.json({ schemaVersion: SYNC_ACTION_SCHEMA_VERSION, results: parsed.invalid } satisfies SyncActionResponse);
  }

  // Cada acción tiene su propio tenantSlug — validamos que el usuario tenga
  // membresía activa. Un solo lote NO puede mezclar tenants.
  const slugs = new Set(parsed.actions.map((a) => a.tenantSlug));
  if (slugs.size !== 1) return errorResponse("INVALID_PAYLOAD", 400);
  const tenantSlug = [...slugs][0];

  // Misma regla que las paginas y los demas endpoints del tenant: tenant ACTIVE,
  // membresia activa y MFA verificado para propietario/administrador. El rol
  // concreto de cada accion lo valida su entrada del registro.
  const access = await resolveTenantAccess(user.id, tenantSlug);
  if (!access.ok) {
    logger.warn("generic sync access denied", { userId: user.id, tenantSlug, reason: access.reason });
    return errorResponse("ACCESS_DENIED", 403);
  }

  const results = await processSyncActionBatch(
    {
      userId: user.id,
      userName: user.name,
      tenantId: access.tenant.id,
      tenantSlug: access.tenant.slug,
      role: access.membership.role,
    },
    parsed.actions,
  );

  const responseBody: SyncActionResponse = {
    schemaVersion: SYNC_ACTION_SCHEMA_VERSION,
    results: [...results, ...parsed.invalid],
  };
  return NextResponse.json(responseBody);
}
