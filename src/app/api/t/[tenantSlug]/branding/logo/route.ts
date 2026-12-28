import { NextResponse } from "next/server";
import { requireTenantAccess } from "@/lib/server/auth";
import { logger } from "@/lib/server/logger";
import { readObject } from "@/lib/server/storage";

export const dynamic = "force-dynamic";

/**
 * Logotipo de la empresa (ADR-086), para sus miembros y los usuarios de su portal. La clave del archivo sale de la
 * empresa resuelta con la sesión, nunca del navegador. Se entrega desde aquí (mismo origen, lo admite la CSP).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { tenant } = await requireTenantAccess(tenantSlug);
  const key = tenant.branding?.logoKey;
  const mimeType = tenant.branding?.logoMime;
  if (!key || (mimeType !== "image/png" && mimeType !== "image/jpeg")) return new NextResponse("No encontrado", { status: 404 });

  try {
    return new NextResponse(new Uint8Array(await readObject(key)), {
      headers: {
        "Content-Type": mimeType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    logger.warn("logo read failed", { tenantId: tenant.id, error: error instanceof Error ? error.message : "unknown" });
    return new NextResponse("No disponible", { status: 503 });
  }
}
