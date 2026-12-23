import { notFound } from "next/navigation";
import { isLiveLocationLegallyApproved } from "@/lib/domain/live-location";
import { getDb } from "@/lib/server/db";
import { resolveEnabledModules, type OptionalModuleKey } from "@/lib/modules";

/**
 * La ubicación en vivo no existe hasta que alguien con criterio legal apruebe su texto y el despliegue declare esa
 * versión en `LIVE_LOCATION_LEGAL_REVIEW` (ADR-069). Vale aunque la empresa tenga la fila del módulo encendida.
 */
export function isModuleLocked(key: OptionalModuleKey): boolean {
  return key === "live_position" && !isLiveLocationLegallyApproved(process.env.LIVE_LOCATION_LEGAL_REVIEW);
}

/** Módulos encendidos según las filas del tenant, sin los que están bloqueados en este despliegue. */
export function resolveAvailableModules(rows: ReadonlyArray<{ key: string; enabled: boolean }>): OptionalModuleKey[] {
  return resolveEnabledModules(rows).filter((key) => !isModuleLocked(key));
}

/** Módulos opcionales encendidos del tenant (ADR-039). El tenant sale siempre del servidor. */
export async function getEnabledModules(tenantId: string): Promise<OptionalModuleKey[]> {
  const rows = await getDb().tenantFeature.findMany({
    where: { tenantId, key: { startsWith: "module." } },
    select: { key: true, enabled: true },
  });
  return resolveAvailableModules(rows);
}

/**
 * Guarda de página: un módulo apagado se comporta como una sección inexistente (404)
 * aunque el usuario conozca la URL. Los permisos por rol se validan aparte.
 */
export async function requireModuleEnabled(tenantId: string, key: OptionalModuleKey): Promise<void> {
  const enabled = await getEnabledModules(tenantId);
  if (!enabled.includes(key)) notFound();
}

/** Para rutas API: un módulo apagado responde 404 (sin `notFound()`, que es de páginas). */
export async function isModuleEnabled(tenantId: string, key: OptionalModuleKey): Promise<boolean> {
  return (await getEnabledModules(tenantId)).includes(key);
}
