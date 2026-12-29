import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiTenantPermission } from "@/lib/server/api-tenant";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { readCappedBody, requireJsonContentType, verifyMutationOrigin } from "@/lib/server/http-security";
import { recordLivePoint } from "@/lib/server/live-location";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/** Un punto enviado por la pantalla del conductor mientras está abierta (ADR-073). La sesión decide quién es. */
const MAX_BODY_BYTES = 1024;

const pointSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  accuracyM: z.number().optional(),
  capturedAt: z.string().datetime(),
});

function errorResponse(code: keyof typeof ErrorCodes, status: number) {
  return NextResponse.json({ error: ErrorCodes[code], message: errorMessages[ErrorCodes[code]] }, { status });
}

export async function POST(request: Request, context: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await context.params;

  if (!verifyMutationOrigin(request).ok) return errorResponse("ORIGIN_MISMATCH", 403);
  if (!requireJsonContentType(request).ok) return errorResponse("INVALID_PAYLOAD", 415);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return errorResponse("INVALID_PAYLOAD", 413);

  const access = await getApiTenantPermission(tenantSlug, "tenant.driverDevice.share");
  if (!access.ok) return access.response;

  const rate = await enforceRateLimit({ scope: "live_position.app", key: `${access.tenant.id}:${access.user.id}`, limit: 20, windowSeconds: 60 });
  if (!rate.allowed) return errorResponse("RATE_LIMITED", 429);

  const capped = await readCappedBody(request, MAX_BODY_BYTES);
  if (!capped) return errorResponse("INVALID_PAYLOAD", 413);
  const body = await capped.text();
  let parsed: z.infer<typeof pointSchema>;
  try {
    parsed = pointSchema.parse(JSON.parse(body));
  } catch {
    return errorResponse("INVALID_PAYLOAD", 400);
  }

  const outcome = await recordLivePoint({
    tenantId: access.tenant.id,
    userId: access.user.id,
    point: { ...parsed, capturedAt: new Date(parsed.capturedAt) },
    source: "APP",
  });
  return NextResponse.json(outcome, { headers: { "Cache-Control": "no-store" } });
}

export const dynamic = "force-dynamic";
