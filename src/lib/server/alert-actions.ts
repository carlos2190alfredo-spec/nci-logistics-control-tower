"use server";

import { revalidatePath } from "next/cache";
import { isUuid, toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";

/**
 * Reconocer («me ocupo») y cerrar alertas operativas. Si la causa sigue, el siguiente chequeo la mantiene reconocida
 * o, si se había cerrado, la vuelve a abrir.
 */
export async function acknowledgeAlertAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  return changeAlert(formData, "ACKNOWLEDGED");
}

export async function closeAlertAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  return changeAlert(formData, "RESOLVED");
}

async function changeAlert(formData: FormData, status: "ACKNOWLEDGED" | "RESOLVED"): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN", "PLATFORM_SUPPORT"]);
  const id = toRecordId(formData.get("alertId"));
  const alert = isUuid(id) ? await getDb().operationalAlert.findUnique({ where: { id }, select: { status: true, tenantId: true, title: true } }) : null;
  if (!alert) return actionError("La alerta no existe.");

  const changed = await getDb().$transaction(async (tx) => {
    // Solo desde el estado que corresponde: dos personas a la vez no pisan lo que hizo la otra.
    const result = await tx.operationalAlert.updateMany({
      where: { id, status: status === "ACKNOWLEDGED" ? "ACTIVE" : { in: ["ACTIVE", "ACKNOWLEDGED"] } },
      data: { status, ...(status === "RESOLVED" ? { resolvedAt: new Date() } : {}) },
    });
    if (result.count !== 1) return false;
    await audit({
      tenantId: alert.tenantId,
      actorId: user.id,
      actorRole: user.platformRole,
      action: status === "RESOLVED" ? "platform.alert.close" : "platform.alert.acknowledge",
      entity: "OperationalAlert",
      entityId: id,
      before: { status: alert.status },
      after: { status, title: alert.title },
    }, tx);
    return true;
  });

  revalidatePath("/platform/errors");
  revalidatePath("/platform/system-status");
  if (!changed) return actionError("La alerta ya cambió de estado. Vuelva a cargar la página.");
  return actionOk(status === "RESOLVED" ? "Alerta cerrada." : "Alerta reconocida.");
}
