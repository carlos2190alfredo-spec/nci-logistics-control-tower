import { getDb } from "@/lib/server/db";
import { summarizeAssetMaintenance } from "@/lib/fleet/maintenance";
import { computeServicesDue, type ServiceDue } from "@/lib/fleet/service-due";
import type { MaintenanceOrder } from "@/generated/prisma";

export async function getMaintenanceOrders(tenantId: string): Promise<MaintenanceOrder[]> {
  return getDb().maintenanceOrder.findMany({
    where: { tenantId },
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
    const key = `${o.assetType}:${o.assetCode}`;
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

/** Mapa assetType:assetCode → bloqueado, para usar en asignaciones/elegibilidad. */
export async function getBlockedAssets(tenantId: string): Promise<Set<string>> {
  const orders = await getDb().maintenanceOrder.findMany({
    where: { tenantId, status: { in: ["PROGRAMADO", "EN_PROGRESO"] }, blocksAsset: true },
    select: { assetType: true, assetCode: true },
  });
  return new Set(orders.map((o) => `${o.assetType}:${o.assetCode}`));
}

/**
 * Servicios por vencer del tenant (ADR-045). Solo lee las columnas necesarias y NUNCA otras empresas:
 * `tenantId` viene de la ruta/sesión verificada por quien llama.
 */
export async function getServicesDue(tenantId: string, now: Date = new Date()): Promise<ServiceDue[]> {
  const orders = await getDb().maintenanceOrder.findMany({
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
  return computeServicesDue(orders, now);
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
        OR: [{ code: { equals: wanted, mode: "insensitive" } }, { plate: { equals: wanted, mode: "insensitive" } }],
      },
      select: { code: true, plate: true },
      take: 10,
    });
  }
  return db.equipment.findMany({
    where: { tenantId, code: { equals: wanted, mode: "insensitive" } },
    select: { code: true },
    take: 10,
  });
}
