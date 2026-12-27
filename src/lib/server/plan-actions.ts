"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

const MAX_LIMIT = 1_000_000;

function limit(label: string) {
  const error = `${label}: escriba un número entero entre 1 y ${MAX_LIMIT.toLocaleString("es-PA")}.`;
  return z.coerce.number({ error }).int(error).min(1, error).max(MAX_LIMIT, error);
}

const limitsSchema = z.object({
  planId: z.string().uuid("Plan no válido."),
  maxUsers: limit("Usuarios"),
  maxDrivers: limit("Conductores"),
  maxVehicles: limit("Vehículos"),
  maxCustomers: limit("Clientes"),
  maxDocuments: limit("Documentos"),
});

/**
 * Cambia los topes de un plan para todas las empresas que lo tienen. Bajar un tope no borra ni desactiva nada: quien ya
 * lo supera solo deja de poder agregar (`plan-limits.ts`).
 */
export async function updatePlanLimitsAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  formData.set("planId", toRecordId(formData.get("planId")));
  const form = parseForm(limitsSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const { planId, ...limits } = form.data;

  const db = getDb();
  const plan = await db.tenantPlan.findUnique({ where: { id: planId } });
  if (!plan) return actionError("El plan no existe.");
  const changed = (Object.keys(limits) as (keyof typeof limits)[]).filter((key) => plan[key] !== limits[key]);
  if (changed.length === 0) return actionOk("No había cambios.");

  await db.$transaction(async (tx) => {
    await tx.tenantPlan.update({ where: { id: plan.id }, data: limits });
    await audit({
      actorId: user.id,
      actorRole: user.platformRole,
      action: "platform.plan.limits_update",
      entity: "TenantPlan",
      entityId: plan.id,
      before: { code: plan.code, ...Object.fromEntries(changed.map((key) => [key, plan[key]])) },
      after: { code: plan.code, ...Object.fromEntries(changed.map((key) => [key, limits[key]])) },
    }, tx);
  });

  revalidatePath("/platform/plans");
  return actionOk(`Límites del plan ${plan.name} guardados.`);
}
