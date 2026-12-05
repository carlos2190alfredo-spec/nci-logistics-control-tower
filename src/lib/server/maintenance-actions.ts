"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/server/tenant-permissions";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { resolveFleetAssetCode } from "@/lib/fleet/asset-code";
import { findFleetAssetCandidates, fixOrderCode } from "@/lib/server/maintenance-data";

const ASSET_TYPES = ["VEHICULO", "EQUIPO"] as const;
const TYPES = ["PREVENTIVO", "CORRECTIVO", "INSPECCION"] as const;
const MANAGE_ROLES = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER"] as const;

function parseDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
function num(v?: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const createSchema = z.object({
  assetType: z.enum(ASSET_TYPES),
  assetCode: z.string().min(1, "Escriba el código del activo.").max(40),
  type: z.enum(TYPES),
  description: z.string().min(2, "Describa el trabajo (mínimo 2 caracteres).").max(500),
  provider: z.string().max(120).optional(),
  cost: z.string().optional(),
  scheduledAt: z.string().optional(),
  odometerKm: z.string().optional(),
  nextServiceKm: z.string().optional(),
  nextServiceAt: z.string().optional(),
  blocksAsset: z.boolean(),
});

/**
 * Registra una orden de mantenimiento (ADR-048). El código del activo debe existir en la flota DEL TENANT: se
 * resuelve contra los vehículos o equipos del tenant (la placa sirve para vehículos) y se guarda el código canónico,
 * de modo que la guarda de asignación y la rentabilidad por activo siempre encuentren la orden.
 */
export async function createMaintenanceOrderAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    return actionError("Su rol no puede registrar órdenes de mantenimiento.");
  }
  const parsed = parseForm(createSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const input = parsed.data;
  // Una casilla desmarcada no envía nada; el formulario manda un marcador para distinguirla de un envío sin el campo
  // (pestaña vieja, cliente directo). Sin marcador se conserva el valor seguro: la orden bloquea.
  const blocksAsset = formData.get("blocksAssetSent") === "1" ? input.blocksAsset : true;

  // Solo activos del tenant de la sesión; `tenantId` nunca viene del formulario.
  const wanted = input.assetCode.trim().replace(/\s+/g, " ");
  const db = getDb();
  const candidates = await findFleetAssetCandidates(tenant.id, input.assetType, wanted);
  const resolved = resolveFleetAssetCode(input.assetType, wanted, candidates);
  if (!resolved.ok) {
    return actionError("Revise el activo.", { fieldErrors: { assetCode: resolved.message } });
  }

  const created = await db.maintenanceOrder.create({
    data: {
      tenantId: tenant.id,
      assetType: input.assetType,
      assetCode: resolved.code,
      type: input.type,
      description: input.description,
      provider: input.provider ?? null,
      cost: num(input.cost),
      scheduledAt: parseDate(input.scheduledAt),
      odometerKm: num(input.odometerKm),
      nextServiceKm: num(input.nextServiceKm),
      nextServiceAt: parseDate(input.nextServiceAt),
      blocksAsset,
      status: "PROGRAMADO",
      createdById: user.id,
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "maintenance.create",
    entity: "MaintenanceOrder",
    entityId: created.id,
    after: {
      assetType: input.assetType,
      assetCode: resolved.code,
      ...(resolved.code !== wanted ? { typedAs: wanted } : {}),
      type: input.type,
      blocksAsset,
    },
  });

  revalidatePath(`/t/${tenantSlug}/maintenance`);
  return actionOk(
    resolved.viaPlate
      ? `Orden registrada para ${resolved.code} (se encontró por la placa ${wanted}).`
      : `Orden registrada para ${resolved.code}.`,
  );
}

const transitionSchema = z.object({
  orderId: z.string().uuid(),
  action: z.enum(["start", "complete", "cancel"]),
});

const STATUS_MAP = { start: "EN_PROGRESO", complete: "COMPLETADO", cancel: "CANCELADO" } as const;

export async function transitionMaintenanceOrderAction(tenantSlug: string, formData: FormData) {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    redirect(`/t/${tenantSlug}/maintenance`);
  }
  const parsed = transitionSchema.parse({
    orderId: formData.get("orderId"),
    action: formData.get("action"),
  });

  const order = await getDb().maintenanceOrder.findFirst({
    where: { id: parsed.orderId, tenantId: tenant.id },
    select: { id: true, status: true },
  });
  if (!order) redirect(`/t/${tenantSlug}/maintenance`);

  const nextStatus = STATUS_MAP[parsed.action];
  await getDb().maintenanceOrder.update({
    where: { id: parsed.orderId },
    data: {
      status: nextStatus,
      ...(parsed.action === "start" ? { startedAt: new Date() } : {}),
      ...(parsed.action === "complete" ? { completedAt: new Date() } : {}),
    },
  });

  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "maintenance.transition",
    entity: "MaintenanceOrder",
    entityId: parsed.orderId,
    before: { status: order!.status },
    after: { status: nextStatus },
  });

  revalidatePath(`/t/${tenantSlug}/maintenance`);
  redirect(`/t/${tenantSlug}/maintenance`);
}

const fixCodeSchema = z.object({
  orderId: z.string().uuid("Orden no válida."),
  assetCode: z.string().min(1, "Escriba el código del activo.").max(40),
});

/**
 * Corrige el código de una orden antigua que no corresponde a la flota (ADR-049). Misma resolución que al crear;
 * la orden se busca con `{ id, tenantId }` y el tipo de activo no se cambia.
 */
export async function fixMaintenanceOrderCodeAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [...MANAGE_ROLES]);
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    return actionError("Su rol no puede corregir órdenes de mantenimiento.");
  }
  const parsed = parseForm(fixCodeSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });

  const wanted = parsed.data.assetCode.trim().replace(/\s+/g, " ");
  const fixed = await fixOrderCode(tenant.id, parsed.data.orderId, wanted);
  if (!fixed.ok) {
    return fixed.field ? actionError("Revise el activo.", { fieldErrors: { assetCode: fixed.message } }) : actionError(fixed.message);
  }
  await audit({
    tenantId: tenant.id,
    actorId: user.id,
    actorRole: membership.role,
    action: "maintenance.fix_code",
    entity: "MaintenanceOrder",
    entityId: parsed.data.orderId,
    before: { assetCode: fixed.before },
    after: { assetCode: fixed.code },
  });
  revalidatePath(`/t/${tenantSlug}/maintenance`);
  revalidatePath(`/t/${tenantSlug}/trips`);
  revalidatePath(`/t/${tenantSlug}/finance`);
  return actionOk(`Orden corregida: ahora apunta a ${fixed.code}.`);
}
