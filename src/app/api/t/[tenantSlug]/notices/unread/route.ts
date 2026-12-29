import { NextResponse } from "next/server";
import { getApiTenantUser } from "@/lib/server/api-tenant";
import { countUnreadNotices } from "@/lib/server/user-notices";

export const dynamic = "force-dynamic";

/** Cuántos avisos sin leer tiene quien pregunta, en esta empresa. Es lo que pinta la campana. */
export async function GET(_request: Request, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const access = await getApiTenantUser(tenantSlug);
  if (!access.ok) return access.response;
  const unread = await countUnreadNotices(access.tenant.id, access.user.id);
  return NextResponse.json({ unread }, { headers: { "Cache-Control": "no-store" } });
}
