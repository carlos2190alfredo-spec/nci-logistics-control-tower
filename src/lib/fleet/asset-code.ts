import type { MaintenanceAssetType } from "@/generated/prisma";

/**
 * Resolución del código de activo de una orden de mantenimiento contra la flota del tenant (ADR-048).
 * PURO y determinista, sin base de datos.
 *
 * Por qué importa: la guarda de asignación compara `assetCode` de forma EXACTA con el código del vehículo o equipo
 * (`VH-1`). Una orden escrita como «vh-1», con espacios o con un código que no existe nunca bloquea la asignación
 * ni cuenta en la rentabilidad del activo. Aquí se normaliza el texto libre al código canónico de la flota o se
 * rechaza con un motivo claro.
 *
 * Reglas:
 * - Se compara sin distinguir mayúsculas ni espacios en los extremos.
 * - Un código de la flota gana siempre sobre una placa.
 * - En vehículos también se acepta la placa (es lo que la gente suele escribir) y se guarda el código del vehículo.
 * - Si dos activos distintos coincidieran tras normalizar, se pide el código exacto en vez de adivinar.
 */

export type FleetAssetRef = { code: string; plate?: string | null };

export type ResolvedAssetCode =
  | { ok: true; code: string; viaPlate: boolean }
  | { ok: false; reason: "empty" | "not_found" | "ambiguous"; message: string };

const ASSET_LABEL: Record<MaintenanceAssetType, string> = { VEHICULO: "vehículo", EQUIPO: "equipo" };

/** Forma comparable de un código: sin espacios en los extremos ni dobles, en mayúsculas. */
export function normalizeFleetCode(value: string): string {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

export function resolveFleetAssetCode(
  assetType: MaintenanceAssetType,
  input: string,
  fleet: readonly FleetAssetRef[],
): ResolvedAssetCode {
  const wanted = normalizeFleetCode(input);
  const label = ASSET_LABEL[assetType];
  if (!wanted) return { ok: false, reason: "empty", message: `Escriba el código del ${label}.` };

  const byCode = fleet.filter((asset) => normalizeFleetCode(asset.code) === wanted);
  if (byCode.length === 1) return { ok: true, code: byCode[0].code, viaPlate: false };
  if (byCode.length > 1) {
    // Los códigos son únicos por empresa, pero distinguen mayúsculas: «vh-1» y «VH-1» pueden coexistir.
    const exact = byCode.find((asset) => asset.code === input.trim());
    if (exact) return { ok: true, code: exact.code, viaPlate: false };
    return { ok: false, reason: "ambiguous", message: `Hay más de un ${label} que coincide con «${input.trim()}». Escriba el código exacto.` };
  }

  if (assetType === "VEHICULO") {
    const byPlate = fleet.filter((asset) => asset.plate && normalizeFleetCode(asset.plate) === wanted);
    if (byPlate.length === 1) return { ok: true, code: byPlate[0].code, viaPlate: true };
    if (byPlate.length > 1) {
      return { ok: false, reason: "ambiguous", message: `Hay más de un ${label} con la placa «${input.trim()}». Escriba el código exacto.` };
    }
  }

  return {
    ok: false,
    reason: "not_found",
    message:
      `No hay ningún ${label} con el código «${input.trim()}» en su flota. ` +
      `Regístrelo primero en Flota o use el código exacto; si no, la orden no bloquearía la asignación ni contaría en la rentabilidad.`,
  };
}

/**
 * ¿La orden apunta a un código que la guarda de asignación no encontraría por código de flota? (ADR-049)
 * Es huérfana si no existe en la flota o si solo coincide por placa. Mayúsculas y espacios no la hacen huérfana:
 * la guarda y la lista de la pantalla de viajes comparan sin distinguirlos.
 */
export function isOrphanAssetCode(assetType: MaintenanceAssetType, code: string, fleet: readonly FleetAssetRef[]): boolean {
  const resolved = resolveFleetAssetCode(assetType, code, fleet);
  return !resolved.ok || resolved.viaPlate;
}
