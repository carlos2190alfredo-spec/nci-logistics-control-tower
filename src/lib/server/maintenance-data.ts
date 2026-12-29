import { escapeLikePattern } from "@/lib/server/like";
import { maintenanceSearchWhere } from "@/lib/server/list-search";
import { getDb } from "@/lib/server/db";
import { summarizeAssetMaintenance } from "@/lib/fleet/maintenance";
import { computeServicesDue, odometerKey, type OdometerReading, type ServiceDue } from "@/lib/fleet/service-due";
import type { MaintenanceOrder } from "@/generated/prisma";
import { isOrphanAssetCode, normalizeFleetCode, resolveFleetAssetCode } from "@/lib/fleet/asset-code";
import type { Prisma } from "@/generated/prisma";

export async function getMaintenanceOrders(tenantId: string, search = ""): Promise<MaintenanceOrder[]> {
  return getDb().maintenanceOrder.findMany({
    where: { tenantId, ...(search ? { AND: [maintenanceSearchWhere(search)] } : {}) },
    orderBy: [{ status: "asc" }, { scheduledAt: "asc" }, { createdAt: "desc" }],
    take: 1000,
  });
}

export type MaintenanceCounts = {
  total: number;
  open: number;
  blockedAssets: number;
};

/** Métricas + activos bloqueados (por código) a partir de órdenes abiertas. */
export function summarizeMaintenance(orders: MaintenanceOrder[]): MaintenanceCounts {
  const byAsset = new Map<string, MaintenanceOrder[]>();
  let open = 0;
  for (const o of orders) {
    if (o.status === "PROGRAMADO" || o.status === "EN_PROGRESO") open += 1;
    const key = `${o.assetType}:${normalizeFleetCode(o.assetCode)}`;
    const arr = byAsset.get(key) ?? [];
    arr.push(o);
    byAsset.set(key, arr);
  }
  let blockedAssets = 0;
  for (const arr of byAsset.values()) {
    if (summarizeAssetMaintenance(arr).blocked) blockedAssets += 1;
  }
  return { total: orders.length, open, blockedAssets };
}

/**
 * Conjunto `assetType:CÓDIGO_NORMALIZADO` de activos bloqueados por una orden abierta bloqueante (ADR-049: sin
 * distinguir mayúsculas ni espacios). Quien consulte debe normalizar con `normalizeFleetCode`.
 */
export async function getBlockedAssets(tenantId: string): Promise<Set<string>> {
  const orders = await getDb().maintenanceOrder.findMany({
    where: { tenantId, status: { in: ["PROGRAMADO", "EN_PROGRESO"] }, blocksAsset: true },
    select: { assetType: true, assetCode: true },
  });
  return new Set(orders.map((o) => `${o.assetType}:${normalizeFleetCode(o.assetCode)}`));
}

/**
 * Servicios por vencer del tenant (ADR-045). Solo lee las columnas necesarias y NUNCA otras empresas:
 * `tenantId` viene de la ruta/sesión verificada por quien llama.
 */
export async function getServicesDue(tenantId: string, now: Date = new Date()): Promise<ServiceDue[]> {
  const [orders, odometers] = await Promise.all([findServiceOrders(tenantId), getOdometerReadings(tenantId)]);
  return computeServicesDue(orders, now, undefined, odometers);
}

/**
 * Lecturas de odómetro de los vehículos del tenant, por código normalizado (ADR-053). El código distingue mayúsculas
 * en la base (`vh-1` y `VH-1` pueden coexistir) pero la regla compara normalizado: si dos vehículos comparten la
 * clave normalizada la lectura es ambigua y se OMITE (sin aviso por km) en vez de atribuirla al vehículo equivocado.
 * Se leen todos los vehículos (no solo los que tienen lectura) para detectar esa colisión. Tope 5 000 por empresa.
 */
export async function getOdometerReadings(tenantId: string): Promise<Map<string, OdometerReading>> {
  const vehicles = await getDb().vehicle.findMany({
    where: { tenantId },
    select: { code: true, odometerKm: true, odometerAt: true },
    orderBy: { code: "asc" },
    take: 5000,
  });
  const map = new Map<string, OdometerReading>();
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const v of vehicles) {
    const key = odometerKey(v.code);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
    if (v.odometerKm !== null) map.set(key, { km: v.odometerKm, at: v.odometerAt });
  }
  for (const key of ambiguous) map.delete(key);
  return map;
}

export type VehicleOdometerRow = { code: string; plate: string; status: string; odometerKm: number | null; odometerAt: Date | null };

/** Vehículos del tenant CON lectura de odómetro (para la tarjeta de odómetro), por código. `total` cuenta todos los que tienen lectura. */
export async function getVehicleOdometers(tenantId: string, limit = 100): Promise<{ rows: VehicleOdometerRow[]; total: number }> {
  const db = getDb();
  const [rows, total] = await Promise.all([
    db.vehicle.findMany({
      where: { tenantId, odometerKm: { not: null } },
      select: { code: true, plate: true, status: true, odometerKm: true, odometerAt: true },
      orderBy: { code: "asc" },
      take: limit,
    }),
    db.vehicle.count({ where: { tenantId, odometerKm: { not: null } } }),
  ]);
  return { rows, total };
}

async function findServiceOrders(tenantId: string) {
  return getDb().maintenanceOrder.findMany({
    // Lo que la regla necesita: el historial completado (ancla, cierres y lecturas de km) y las órdenes abiertas
    // que podrían cubrir el servicio (solo preventivas/inspecciones). Lo más reciente primero: si un tenant supera
    // el tope, lo que se descarta es historial antiguo, nunca la orden vigente.
    where: {
      tenantId,
      OR: [{ status: "COMPLETADO" }, { status: { in: ["PROGRAMADO", "EN_PROGRESO"] }, type: { in: ["PREVENTIVO", "INSPECCION"] } }],
    },
    orderBy: { createdAt: "desc" },
    select: {
      assetType: true,
      assetCode: true,
      type: true,
      status: true,
      createdAt: true,
      completedAt: true,
      odometerKm: true,
      nextServiceAt: true,
      nextServiceKm: true,
    },
    take: 5000,
  });
}

/** Códigos de la flota del tenant (vehículos y equipos) para sugerir en el formulario de órdenes (ADR-048). */
export async function getFleetAssetCodes(tenantId: string): Promise<{ vehicles: string[]; equipment: string[] }> {
  const [vehicles, equipment] = await Promise.all([
    getDb().vehicle.findMany({ where: { tenantId }, select: { code: true }, orderBy: { code: "asc" }, take: 500 }),
    getDb().equipment.findMany({ where: { tenantId }, select: { code: true }, orderBy: { code: "asc" }, take: 500 }),
  ]);
  return { vehicles: vehicles.map((v) => v.code), equipment: equipment.map((e) => e.code) };
}

/**
 * Activos de la flota DEL TENANT que podrían ser el código escrito (sin distinguir mayúsculas; en vehículos, también
 * por placa). `tenantId` viene de la ruta/sesión verificada, nunca del formulario.
 */
export async function findFleetAssetCandidates(
  tenantId: string,
  assetType: "VEHICULO" | "EQUIPO",
  wanted: string,
): Promise<{ code: string; plate?: string | null }[]> {
  const db = getDb();
  if (assetType === "VEHICULO") {
    return db.vehicle.findMany({
      where: {
        tenantId,
        OR: [{ code: { equals: escapeLikePattern(wanted), mode: "insensitive" } }, { plate: { equals: escapeLikePattern(wanted), mode: "insensitive" } }],
      },
      select: { code: true, plate: true },
      take: 10,
    });
  }
  return db.equipment.findMany({
    where: { tenantId, code: { equals: escapeLikePattern(wanted), mode: "insensitive" } },
    select: { code: true },
    take: 10,
  });
}

type BlockingOrder = { assetType: string; assetCode: string };
type OrderDb = Pick<Prisma.TransactionClient, "maintenanceOrder">;

/**
 * Órdenes abiertas que bloquean un activo de la empresa. Siempre acotado por `tenantId`; las órdenes abiertas
 * bloqueantes de una empresa son pocas, por eso se filtra en memoria y SIN tope (un tope haría fallar hacia «permitir»).
 */
export function findBlockingOrders(tenantId: string, db: OrderDb = getDb()): Promise<BlockingOrder[]> {
  return db.maintenanceOrder.findMany({
    where: { tenantId, status: { in: ["PROGRAMADO", "EN_PROGRESO"] }, blocksAsset: true },
    select: { assetType: true, assetCode: true },
  });
}

/** Códigos de esas órdenes que tocan al vehículo o al equipo. Compara sin distinguir mayúsculas ni espacios (ADR-049). */
export function blockingCodesFor(orders: BlockingOrder[], vehicleCode: string | null, equipmentCode?: string | null): string[] {
  const vehicleKey = vehicleCode ? normalizeFleetCode(vehicleCode) : null;
  const equipmentKey = equipmentCode ? normalizeFleetCode(equipmentCode) : null;
  const hits = orders.filter((o) => {
    const key = normalizeFleetCode(o.assetCode);
    return (o.assetType === "VEHICULO" && vehicleKey !== null && key === vehicleKey) || (o.assetType === "EQUIPO" && equipmentKey !== null && key === equipmentKey);
  });
  return [...new Set(hits.map((o) => o.assetCode))];
}

/** Códigos con orden abierta bloqueante para el vehículo (y equipo) que se quiere asignar. */
export async function findBlockingOrderCodes(
  tenantId: string,
  vehicleCode: string,
  equipmentCode?: string | null,
  db: OrderDb = getDb(),
): Promise<string[]> {
  return blockingCodesFor(await findBlockingOrders(tenantId, db), vehicleCode, equipmentCode);
}

export type OrphanOrder = { id: string; assetType: "VEHICULO" | "EQUIPO"; assetCode: string; status: string; description: string };

/** Órdenes del tenant cuyo código no corresponde a un activo de la flota (ADR-049), las más recientes primero. */
export async function getOrphanOrders(tenantId: string, limit = 20): Promise<{ total: number; rows: OrphanOrder[] }> {
  const db = getDb();
  const [orders, vehicles, equipment] = await Promise.all([
    db.maintenanceOrder.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      select: { id: true, assetType: true, assetCode: true, status: true, description: true },
      take: 5000,
    }),
    db.vehicle.findMany({ where: { tenantId }, select: { code: true, plate: true } }),
    db.equipment.findMany({ where: { tenantId }, select: { code: true } }),
  ]);
  const orphans = orders.filter((o) => isOrphanAssetCode(o.assetType, o.assetCode, o.assetType === "VEHICULO" ? vehicles : equipment));
  return { total: orphans.length, rows: orphans.slice(0, limit) };
}

export type FixOrderCodeResult =
  | { ok: true; before: string; code: string }
  | { ok: false; reason: "not_found" | "not_orphan" | "invalid" | "changed"; message: string; field?: boolean };

/**
 * Corrige el código de una orden ANTIGUA que no corresponde a la flota (ADR-049). Solo `tenantId` de la sesión:
 * la orden se busca con `{ id, tenantId }`; solo se corrigen órdenes huérfanas (nunca se reasigna el historial o el
 * bloqueo de una orden correcta a otro activo); el tipo de activo no cambia; y la escritura exige que el código siga
 * siendo el leído, de modo que dos correcciones concurrentes no se pisan.
 */
export async function fixOrderCode(
  tenantId: string,
  orderId: string,
  wanted: string,
  /** Se ejecuta en la misma transacción que la corrección: si falla, la corrección se revierte. */
  record?: (tx: Prisma.TransactionClient, change: { before: string; code: string }) => Promise<void>,
): Promise<FixOrderCodeResult> {
  const db = getDb();
  const order = await db.maintenanceOrder.findFirst({
    where: { id: orderId, tenantId },
    select: { id: true, assetType: true, assetCode: true },
  });
  if (!order) return { ok: false, reason: "not_found", message: "No se encontró la orden." };

  const [current, target] = await Promise.all([
    findFleetAssetCandidates(tenantId, order.assetType, order.assetCode.trim().replace(/\s+/g, " ")),
    findFleetAssetCandidates(tenantId, order.assetType, wanted),
  ]);
  if (!isOrphanAssetCode(order.assetType, order.assetCode, current)) {
    return { ok: false, reason: "not_orphan", message: "Esta orden ya apunta a un activo de la flota; no necesita corrección." };
  }
  const resolved = resolveFleetAssetCode(order.assetType, wanted, target);
  if (!resolved.ok) return { ok: false, reason: "invalid", message: resolved.message, field: true };

  const updated = await db.$transaction(async (tx) => {
    const result = await tx.maintenanceOrder.updateMany({
      where: { id: order.id, tenantId, assetCode: order.assetCode },
      data: { assetCode: resolved.code },
    });
    if (result.count === 1) await record?.(tx, { before: order.assetCode, code: resolved.code });
    return result.count;
  });
  if (updated !== 1) return { ok: false, reason: "changed", message: "La orden cambió mientras la corregía. Recargue e intente de nuevo." };
  return { ok: true, before: order.assetCode, code: resolved.code };
}
