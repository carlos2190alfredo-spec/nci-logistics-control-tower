import { NextResponse } from "next/server";
import { requireTenantPermission } from "@/lib/server/auth";
import { isModuleEnabled } from "@/lib/server/modules";
import { recordPhotoResponse } from "@/lib/server/record-photo-response";

export const dynamic = "force-dynamic";

/** Foto de un contenedor: la ve quien puede ver el registro. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenantSlug: string; containerId: string; fileId: string }> },
) {
  const { tenantSlug, containerId, fileId } = await params;
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.containers.view");
  if (!(await isModuleEnabled(tenant.id, "containers"))) return new NextResponse("No encontrado", { status: 404 });
  return recordPhotoResponse(request, { tenantId: tenant.id, userId: user.id, role: membership.role }, { containerId: containerId }, fileId);
}
