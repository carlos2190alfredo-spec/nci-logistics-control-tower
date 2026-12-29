"use server";

import { toRecordId } from "@/lib/ids";
import { eventDay, tenantLocalDate } from "@/lib/datetime";
import { optionalText, requiredText } from "@/lib/server/form-schemas";
import { AMOUNT_MESSAGE, parseAmount } from "@/lib/finance/amount";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { requireModuleEnabled } from "@/lib/server/modules";
import { getDb } from "@/lib/server/db";
import { requireRecentIdentity } from "@/lib/server/recent-identity";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { parseForm } from "@/lib/catalog/form";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { normalizeFleetCode, resolveFleetAssetCode } from "@/lib/fleet/asset-code";
import { KM_MESSAGE, parseKm } from "@/lib/fleet/odometer";
import { findFleetAssetCandidates, fixOrderCode } from "@/lib/server/maintenance-data";

const ASSET_TYPES = ["VEHICULO", "EQUIPO"] as const;
const TYPES = ["PREVENTIVO", "CORRECTIVO", "INSPECCION"] as const;

function parseDate(v?: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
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
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.manage");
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

  // Los km van a columnas enteras: un decimal, un negativo o un número enorme reventaría el guardado (o falsearía el
  // aviso por km), así que se rechazan junto al campo en lugar de fallar con un error genérico.
  const kmErrors: Record<string, string> = {};
  for (const field of ["odometerKm", "nextServiceKm"] as const) {
    if (input[field] && parseKm(input[field]) === null) kmErrors[field] = KM_MESSAGE;
  }
  if (Object.keys(kmErrors).length) return actionError("Revise los kilómetros.", { fieldErrors: kmErrors });

  const cost = input.cost ? parseAmount(input.cost) : null;
  if (input.cost && cost === null) return actionError("Revise el costo.", { fieldErrors: { cost: AMOUNT_MESSAGE } });

  await db.$transaction(async (tx) => {
    const created = await tx.maintenanceOrder.create({
      data: {
        tenantId: tenant.id,
        assetType: input.assetType,
        assetCode: resolved.code,
        type: input.type,
        description: input.description,
        provider: input.provider ?? null,
        cost,
        scheduledAt: parseDate(input.scheduledAt),
        odometerKm: parseKm(input.odometerKm),
        nextServiceKm: parseKm(input.nextServiceKm),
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
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}/maintenance`);
  return actionOk(
    resolved.viaPlate
      ? `Orden registrada para ${resolved.code} (se encontró por la placa ${wanted}).`
      : `Orden registrada para ${resolved.code}.`,
  );
}

const updateSchema = z.object({
  orderId: z.string().uuid(),
  description: requiredText("la descripción del trabajo", 2, 500),
  provider: optionalText("el proveedor", 120),
  scheduledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Revise la fecha programada.").optional(),
});

/** Corrige descripción, proveedor y fecha programada de una orden abierta; las cerradas son historial. */
export async function updateMaintenanceOrderAction(
  tenantSlug: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.manage");
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) return actionError("Su rol no puede editar órdenes de mantenimiento.");

  formData.set("orderId", toRecordId(formData.get("orderId")));
  const form = parseForm(updateSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const parsed = form.data;

  const db = getDb();
  const order = await db.maintenanceOrder.findFirst({
    where: { id: parsed.orderId, tenantId: tenant.id },
    select: { id: true, status: true, description: true, provider: true, scheduledAt: true },
  });
  if (!order) return actionError("La orden no existe en su empresa.");
  const closed = "La orden ya está completada o cancelada: no admite cambios.";
  if (order.status !== "PROGRAMADO" && order.status !== "EN_PROGRESO") return actionError(closed);

  const data = {
    description: parsed.description,
    provider: parsed.provider ?? null,
    scheduledAt:
      order.scheduledAt && eventDay(order.scheduledAt) === parsed.scheduledAt ? order.scheduledAt : parseDate(parsed.scheduledAt),
  };
  const comparable = (value: unknown) => (value instanceof Date ? value.getTime() : value);
  const changed = (Object.keys(data) as (keyof typeof data)[]).filter((key) => comparable(order[key]) !== comparable(data[key]));
  if (changed.length === 0) return actionOk("No había cambios.");

  const saved = await db.$transaction(async (tx) => {
    const result = await tx.maintenanceOrder.updateMany({
      where: { id: order.id, tenantId: tenant.id, status: order.status },
      data,
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "maintenance.update",
      entity: "MaintenanceOrder",
      entityId: order.id,
      before: Object.fromEntries(changed.map((key) => [key, order[key]])),
      after: Object.fromEntries(changed.map((key) => [key, data[key]])),
    }, tx);
    return true;
  });
  if (!saved) return actionError("La orden cambió mientras la editaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/maintenance`);
  return actionOk("Orden actualizada.");
}

const transitionSchema = z.object({
  orderId: z.string().uuid(),
  action: z.enum(["start", "complete", "cancel"]),
});

/** Motivo mínimo para cambiar un costo ya anotado. */
const COST_REASON_MIN = 3;

const STATUS_MAP = { start: "EN_PROGRESO", complete: "COMPLETADO", cancel: "CANCELADO" } as const;
const ALLOWED_FROM = {
  start: ["PROGRAMADO"],
  complete: ["PROGRAMADO", "EN_PROGRESO"],
  cancel: ["PROGRAMADO", "EN_PROGRESO"],
} as const satisfies Record<"start" | "complete" | "cancel", readonly string[]>;

export async function transitionMaintenanceOrderAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.manage");
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    redirect(`/t/${tenantSlug}/maintenance`);
  }
  const form = transitionSchema.safeParse({
    orderId: toRecordId(formData.get("orderId")),
    action: formData.get("action"),
  });
  if (!form.success) return actionError("Esa acción no está disponible.");
  const parsed = form.data;

  // FIN-10: el costo real suele saberse al terminar. Opcional; mal escrito, la orden no se completa.
  const rawCost = parsed.action === "complete" ? String(formData.get("cost") ?? "").trim() : "";
  const cost = rawCost ? parseAmount(rawCost) : null;
  if (rawCost && cost === null) redirect(`/t/${tenantSlug}/maintenance?aviso=costo-invalido`);

  const db = getDb();
  const order = await db.maintenanceOrder.findFirst({
    where: { id: parsed.orderId, tenantId: tenant.id },
    select: { id: true, status: true, assetType: true, assetCode: true, odometerKm: true, createdAt: true, cost: true },
  });
  if (!order) return actionError("La orden no existe en su empresa.");

  const nextStatus = STATUS_MAP[parsed.action];
  // Solo se avanza desde un estado válido (no se «completa» una orden ya completada o cancelada) y la escritura va
  // condicionada al estado leído: repetir el envío o dos pestañas no reescriben `completedAt` ni la lectura del vehículo.
  const allowedFrom = ALLOWED_FROM[parsed.action];
  if (!(allowedFrom as readonly string[]).includes(order.status)) {
    revalidatePath(`/t/${tenantSlug}/maintenance`);
    redirect(`/t/${tenantSlug}/maintenance`);
  }

  // Al completar se puede fijar cuándo toca el siguiente servicio (vacío conserva lo ya anotado) y, si el costo final
  // difiere del que ya tenía la orden, decir por qué: ese cambio queda auditado.
  const completing = parsed.action === "complete";
  const typed = (name: string) => (completing ? String(formData.get(name) ?? "").trim() : "");
  const rawNextAt = typed("nextServiceAt");
  const rawNextKm = typed("nextServiceKm");
  const costReason = typed("costReason").slice(0, 200);
  const nextServiceAt = /^\d{4}-\d{2}-\d{2}$/.test(rawNextAt) ? parseDate(rawNextAt) : null;
  const nextServiceKm = parseKm(rawNextKm);
  const costChanged = cost !== null && order.cost !== null && Number(order.cost) !== Number(cost);
  const errors: Record<string, string> = {};
  if (rawNextAt && !nextServiceAt) errors.nextServiceAt = "Revise la fecha del próximo servicio.";
  else if (nextServiceAt && rawNextAt < tenantLocalDate(new Date())) errors.nextServiceAt = "La fecha del próximo servicio no puede haber pasado.";
  if (rawNextKm && nextServiceKm === null) errors.nextServiceKm = KM_MESSAGE;
  else if (nextServiceKm !== null && order.odometerKm !== null && nextServiceKm <= order.odometerKm) {
    errors.nextServiceKm = `El próximo servicio debe pasar de los ${order.odometerKm.toLocaleString("es-PA")} km de esta orden.`;
  }
  if (costChanged && costReason.length < COST_REASON_MIN) errors.costReason = "Escriba por qué cambia el costo ya anotado.";
  if (Object.keys(errors).length) return actionError(Object.values(errors)[0]!, { fieldErrors: errors });

  // Cancelar anula la orden y libera el equipo que bloqueaba (SEG-08).
  if (parsed.action === "cancel") {
    const identity = await requireRecentIdentity();
    if (identity) return identity;
  }

  // La orden y la lectura del odómetro cambian juntas o ninguna. Al completar una orden de un vehículo con odómetro,
  // esa lectura pasa a ser la última del vehículo si es MAYOR que la guardada (nunca baja una más alta: para corregir
  // hacia abajo se usa el registro manual con «corrección»). La lectura se fecha con la creación de la orden, que es
  // cuando se tomó, no con «hoy»: así «lectura vieja» sigue siendo visible.
  await db.$transaction(async (tx) => {
    const moved = await tx.maintenanceOrder.updateMany({
      where: { id: order.id, tenantId: tenant.id, status: order.status },
      data: {
        status: nextStatus,
        ...(parsed.action === "start" ? { startedAt: new Date() } : {}),
        ...(parsed.action === "complete" ? { completedAt: new Date() } : {}),
        ...(cost !== null ? { cost } : {}),
        ...(nextServiceAt ? { nextServiceAt } : {}),
        ...(nextServiceKm !== null ? { nextServiceKm } : {}),
      },
    });
    if (moved.count === 0) return;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "maintenance.transition",
      entity: "MaintenanceOrder",
      entityId: order.id,
      before: { status: order.status, ...(costChanged ? { cost: order.cost?.toString() } : {}) },
      after: {
        status: nextStatus,
        ...(cost !== null ? { cost } : {}),
        ...(costChanged ? { reason: costReason } : {}),
        ...(nextServiceAt ? { nextServiceAt: rawNextAt } : {}),
        ...(nextServiceKm !== null ? { nextServiceKm } : {}),
      },
    }, tx);
    if (parsed.action === "complete" && order.assetType === "VEHICULO" && order.odometerKm !== null) {
      const vehicle = await findVehicleByCode(tenant.id, order.assetCode, tx);
      if (vehicle) {
        const result = await tx.vehicle.updateMany({
          where: { id: vehicle.id, tenantId: tenant.id, OR: [{ odometerKm: null }, { odometerKm: { lt: order.odometerKm } }] },
          data: { odometerKm: order.odometerKm, odometerAt: order.createdAt },
        });
        if (result.count > 0) {
          await audit({
            tenantId: tenant.id, actorId: user.id, actorRole: membership.role,
            action: "vehicle.odometer", entity: "Vehicle", entityId: vehicle.id,
            before: { odometerKm: vehicle.odometerKm }, after: { odometerKm: order.odometerKm, source: "maintenance_order", orderId: order.id },
          }, tx);
        }
      }
    }
  });

  revalidatePath(`/t/${tenantSlug}`, "layout");
  redirect(`/t/${tenantSlug}/maintenance`);
}

const costSchema = z.object({
  orderId: z.string().uuid("Orden no válida."),
  cost: requiredText("el costo", 1, 20),
  reason: requiredText("el motivo", COST_REASON_MIN, 200),
});

/**
 * Anota o corrige el costo de una orden ya registrada o completada, siempre con motivo y auditado. Cambiar el costo de
 * una orden completada (ya cuenta en la rentabilidad del activo) pide además confirmar la identidad (ADR-078).
 */
export async function correctMaintenanceCostAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.manage");
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    return actionError("Su rol no puede corregir el costo de una orden.");
  }
  formData.set("orderId", toRecordId(formData.get("orderId")));
  const form = parseForm(costSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors, values: form.values });
  const cost = parseAmount(form.data.cost);
  if (cost === null) return actionError("Revise el costo.", { fieldErrors: { cost: AMOUNT_MESSAGE }, values: form.data });

  const db = getDb();
  const order = await db.maintenanceOrder.findFirst({
    where: { id: form.data.orderId, tenantId: tenant.id },
    select: { id: true, status: true, cost: true },
  });
  if (!order) return actionError("La orden no existe en su empresa.");
  if (order.status === "CANCELADO") return actionError("La orden está cancelada: no admite costo.");
  if (order.cost !== null && Number(order.cost) === Number(cost)) return actionOk("Ese ya es el costo anotado: no había cambios.");

  if (order.cost !== null && order.status === "COMPLETADO") {
    const identity = await requireRecentIdentity();
    if (identity) return identity;
  }

  // Condicionada al estado y al costo leídos: dos correcciones a la vez no se pisan en silencio.
  const saved = await db.$transaction(async (tx) => {
    const result = await tx.maintenanceOrder.updateMany({
      where: { id: order.id, tenantId: tenant.id, status: order.status, cost: order.cost },
      data: { cost },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "maintenance.cost",
      entity: "MaintenanceOrder",
      entityId: order.id,
      before: { cost: order.cost?.toString() ?? null },
      after: { cost, reason: form.data.reason },
    }, tx);
    return true;
  });
  if (!saved) return actionError("La orden cambió mientras la editaba. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}/maintenance`);
  revalidatePath(`/t/${tenantSlug}/finance`);
  return actionOk("Costo guardado.");
}

/** Vehículo del tenant por código (sin distinguir mayúsculas ni espacios). Nunca de otra empresa. */
async function findVehicleByCode(tenantId: string, code: string, client: Pick<ReturnType<typeof getDb>, "vehicle"> = getDb()) {
  const wanted = code.trim().replace(/\s+/g, " ");
  const candidates = await client.vehicle.findMany({
    where: { tenantId, code: { equals: wanted, mode: "insensitive" } },
    select: { id: true, code: true, odometerKm: true },
    take: 5,
  });
  const exact = candidates.filter((v) => normalizeFleetCode(v.code) === normalizeFleetCode(wanted));
  return exact.length === 1 ? exact[0] : null;
}

const odometerSchema = z.object({
  assetCode: z.string().min(1, "Escriba el código o la placa del vehículo.").max(40),
  km: z.string().min(1, KM_MESSAGE),
  correction: z.boolean(),
});

/**
 * Registra la lectura actual del odómetro de un vehículo (ADR-053). El vehículo se resuelve contra la flota DEL
 * TENANT (código o placa). Una lectura menor que la guardada solo se acepta marcada como corrección, porque un
 * odómetro no retrocede y casi siempre es un error de digitación; la escritura va condicionada a la lectura vista
 * para que dos personas registrando a la vez no se pisen. Cada cambio queda auditado.
 */
export async function recordOdometerAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.manage");
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    return actionError("Su rol no puede registrar el odómetro.");
  }
  const parsed = parseForm(odometerSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });
  const km = parseKm(parsed.data.km);
  if (km === null) return actionError("Revise el odómetro.", { fieldErrors: { km: KM_MESSAGE } });

  const wanted = parsed.data.assetCode.trim().replace(/\s+/g, " ");
  const candidates = await findFleetAssetCandidates(tenant.id, "VEHICULO", wanted);
  const resolved = resolveFleetAssetCode("VEHICULO", wanted, candidates);
  if (!resolved.ok) return actionError("Revise el vehículo.", { fieldErrors: { assetCode: resolved.message } });

  const db = getDb();
  const vehicle = await db.vehicle.findFirst({
    where: { tenantId: tenant.id, code: resolved.code },
    select: { id: true, code: true, odometerKm: true },
  });
  if (!vehicle) return actionError("El vehículo no existe en su empresa.");

  const correction = parsed.data.correction;
  if (vehicle.odometerKm !== null && km < vehicle.odometerKm && !correction) {
    return actionError("El odómetro no puede bajar.", {
      fieldErrors: {
        km: `La última lectura de ${vehicle.code} es ${vehicle.odometerKm.toLocaleString("es-PA")} km. Si ${km.toLocaleString("es-PA")} km corrige un error, marque «Es una corrección».`,
      },
    });
  }

  // Escritura condicionada a la lectura que vimos (y, sin corrección, a que no baje): si otra persona registró en
  // medio, no se pisa en silencio.
  const written = await db.$transaction(async (tx) => {
    const result = await tx.vehicle.updateMany({
      where: {
        id: vehicle.id,
        tenantId: tenant.id,
        ...(vehicle.odometerKm === null ? { odometerKm: null } : correction ? { odometerKm: vehicle.odometerKm } : { odometerKm: { gte: vehicle.odometerKm, lte: km } }),
      },
      data: { odometerKm: km, odometerAt: new Date() },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id, actorId: user.id, actorRole: membership.role,
      action: "vehicle.odometer", entity: "Vehicle", entityId: vehicle.id,
      before: { odometerKm: vehicle.odometerKm },
      after: { odometerKm: km, source: "manual", ...(correction && vehicle.odometerKm !== null && km < vehicle.odometerKm ? { correction: true } : {}) },
    }, tx);
    return true;
  });
  if (!written) {
    return actionError("Otra persona actualizó el odómetro de este vehículo mientras tanto. Recargue la página y vuelva a intentarlo.");
  }
  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk(`Odómetro de ${vehicle.code} registrado: ${km.toLocaleString("es-PA")} km.`);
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
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.maintenance.manage");
  await requireModuleEnabled(tenant.id, "maintenance");
  if (!hasPermission(membership.role, "tenant.maintenance.manage")) {
    return actionError("Su rol no puede corregir órdenes de mantenimiento.");
  }
  const parsed = parseForm(fixCodeSchema, formData);
  if (!parsed.ok) return actionError(parsed.message, { fieldErrors: parsed.fieldErrors, values: parsed.values });

  const wanted = parsed.data.assetCode.trim().replace(/\s+/g, " ");
  const fixed = await fixOrderCode(tenant.id, parsed.data.orderId, wanted, (tx, change) =>
    audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "maintenance.fix_code",
      entity: "MaintenanceOrder",
      entityId: parsed.data.orderId,
      before: { assetCode: change.before },
      after: { assetCode: change.code },
    }, tx),
  );
  if (!fixed.ok) {
    return fixed.field ? actionError("Revise el activo.", { fieldErrors: { assetCode: fixed.message } }) : actionError(fixed.message);
  }
  revalidatePath(`/t/${tenantSlug}/maintenance`);
  revalidatePath(`/t/${tenantSlug}/trips`);
  revalidatePath(`/t/${tenantSlug}/finance`);
  return actionOk(`Orden corregida: ahora apunta a ${fixed.code}.`);
}
