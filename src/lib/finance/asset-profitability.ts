import type { MaintenanceAssetType, MaintenanceStatus } from "@/generated/prisma";
import { normalizeFleetCode } from "@/lib/fleet/asset-code";
import { summarizeProfitability, type ProfitabilitySummary } from "@/lib/finance/profitability";

/**
 * Rentabilidad por activo (vehículo o equipo) neta del costo de mantenimiento (ADR-046).
 * PURO y determinista, sin IA ni base de datos. El margen de los viajes (`ProfitabilitySummary`) ya se calcula
 * aparte; aquí solo se le resta lo gastado en órdenes de mantenimiento COMPLETADAS con costo.
 *
 * - El código del activo se compara sin distinguir mayúsculas ni espacios en los extremos.
 * - Las órdenes de mantenimiento no tienen moneda configurable en la interfaz (siempre USD), igual que las
 *   líneas financieras, así que se suman sin conversión.
 * - Ambos importes son acumulados de todo el historial: el margen neto compara lo mismo con lo mismo.
 */

export type MaintenanceCostLite = {
  assetType: MaintenanceAssetType;
  assetCode: string;
  status: MaintenanceStatus;
  cost: number | null;
};

export type AssetGroupLike = {
  key: string;
  label: string;
  count: number;
  summary: ProfitabilitySummary;
};

export type AssetProfitability = AssetGroupLike & {
  /** Costo de mantenimiento acumulado (órdenes completadas con costo). */
  maintenanceCost: number;
  /** Margen de los viajes menos el mantenimiento. */
  netMargin: number;
  /** Margen neto sobre ingresos, 1 decimal; −100 si solo hay costos. */
  netMarginPct: number;
  /**
   * Hay costo de mantenimiento pero el código no corresponde a ningún activo de la flota (el código de la orden es
   * texto libre: puede traer la placa o un código viejo). Se muestra como aviso, no se oculta.
   */
  unmatched: boolean;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Misma normalización que la guarda de asignación y las órdenes nuevas (ADR-049). */
export function normalizeAssetCode(code: string): string {
  return normalizeFleetCode(code);
}

/** Suma el costo de mantenimiento completado de un tipo de activo, por código normalizado. */
export function maintenanceCostByAsset(
  orders: readonly MaintenanceCostLite[],
  assetType: MaintenanceAssetType,
): Map<string, { label: string; cost: number }> {
  const out = new Map<string, { label: string; cost: number }>();
  for (const order of orders) {
    if (order.assetType !== assetType || order.status !== "COMPLETADO") continue;
    if (order.cost === null || !Number.isFinite(order.cost) || order.cost <= 0) continue;
    const key = normalizeAssetCode(order.assetCode);
    const current = out.get(key) ?? { label: order.assetCode.trim(), cost: 0 };
    current.cost = round2(current.cost + order.cost);
    out.set(key, current);
  }
  return out;
}

/**
 * Une el margen por activo con su costo de mantenimiento. Un activo con mantenimiento y sin viajes con líneas
 * financieras también aparece (costo puro). `groups[].key` debe ser el código del activo. `knownCodes` (códigos
 * normalizados de la flota) permite marcar las filas de costo puro cuyo código no existe en la flota.
 */
export function withMaintenanceCost(
  groups: readonly AssetGroupLike[],
  maintenance: ReadonlyMap<string, { label: string; cost: number }>,
  knownCodes?: ReadonlySet<string>,
): AssetProfitability[] {
  const rows: AssetProfitability[] = [];
  const seen = new Set<string>();

  const build = (group: AssetGroupLike, maintenanceCost: number, unmatched = false): AssetProfitability => {
    const netMargin = round2(group.summary.margin - maintenanceCost);
    const revenue = group.summary.revenue;
    const netMarginPct = revenue > 0 ? Math.round((netMargin / revenue) * 1000) / 10 : maintenanceCost > 0 || netMargin < 0 ? -100 : 0;
    return { ...group, maintenanceCost, netMargin, netMarginPct, unmatched };
  };

  for (const group of groups) {
    const key = normalizeAssetCode(group.key);
    // Si dos grupos comparten código normalizado, el mantenimiento se descuenta una sola vez (al primero).
    const alreadyApplied = seen.has(key);
    seen.add(key);
    rows.push(build(group, alreadyApplied ? 0 : (maintenance.get(key)?.cost ?? 0)));
  }
  for (const [key, entry] of maintenance) {
    if (seen.has(key)) continue;
    const unmatched = knownCodes ? !knownCodes.has(key) : false;
    rows.push(build({ key, label: entry.label, count: 0, summary: summarizeProfitability([]) }, entry.cost, unmatched));
  }

  return rows.sort((a, b) => b.netMargin - a.netMargin || a.label.localeCompare(b.label));
}
