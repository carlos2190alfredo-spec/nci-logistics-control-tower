import { NextResponse } from "next/server";
import { requireTenantPermission } from "@/lib/server/auth";
import { clientIpFrom } from "@/lib/server/http-security";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { ErrorCodes, errorMessages } from "@/lib/server/errors";
import { normalizeSearchQuery, searchTenantRecords } from "@/lib/server/global-search";

export const dynamic = "force-dynamic";

/**
 * Búsqueda global del centro de control (ADR-056). El tenant sale de la ruta, la sesión y la membresía
 * verificada; el cliente solo aporta el texto. Solo roles con vista operativa; límite de frecuencia por
 * usuario; respuestas sin caché compartida.
 */
export async function GET(request: Request, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.view");

  const rate = await enforceRateLimit({
    scope: "tenant.search",
    key: `${tenant.id}:${user.id}:${clientIpFrom(request)}`,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: ErrorCodes.RATE_LIMITED, message: errorMessages.RATE_LIMITED },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "private, no-store" } },
    );
  }

  const q = normalizeSearchQuery(new URL(request.url).searchParams.get("q"));
  const hits = q ? await searchTenantRecords({ tenantId: tenant.id, tenantSlug: tenant.slug, role: membership.role }, q) : [];
  return NextResponse.json({ hits }, { headers: { "Cache-Control": "private, no-store" } });
}
