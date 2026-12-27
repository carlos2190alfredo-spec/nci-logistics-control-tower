"use server";

import { revalidatePath } from "next/cache";
import { toRecordId } from "@/lib/ids";
import { driverAuthorizationCodes } from "@/lib/domain/driver-authorizations";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

/**
 * Qué tipos de servicio puede hacer un conductor (los exige la asignación, `dispatch-gates.ts`).
 * Ninguno marcado = cualquiera. No toca los viajes ya asignados.
 */
export async function updateDriverAuthorizationsAction(
  tenantSlug: string,
  driverId: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.drivers.manage");
  const id = toRecordId(driverId);
  const chosen = [...new Set(formData.getAll("serviceCode").map(String))].sort();

  const error = await getDb().$transaction(async (tx) => {
    // La misma fila que bloquea la asignación: no se cambian a mitad de un despacho.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM drivers WHERE id = ${id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const driver = locked.length
      ? await tx.driver.findFirst({ where: { id, tenantId: tenant.id }, select: { authorizations: true } })
      : null;
    if (!driver) return "El conductor no existe o no pertenece a esta empresa.";
    const known = await tx.serviceType.findMany({ where: { tenantId: tenant.id, code: { in: chosen } }, select: { code: true } });
    if (known.length !== chosen.length) return "Elija solo servicios de su empresa. Recargue la página.";

    await tx.driver.update({ where: { id }, data: { authorizations: chosen } });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.authorizations.update",
      entity: "Driver",
      entityId: id,
      before: { authorizations: driverAuthorizationCodes(driver.authorizations) },
      after: { authorizations: chosen },
    }, tx);
    return null;
  });
  if (error) return actionError(error);

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk(
    chosen.length
      ? "Autorizaciones guardadas. Solo se le podrán asignar los servicios marcados."
      : "Autorizaciones guardadas. Puede hacer cualquier servicio.",
  );
}
