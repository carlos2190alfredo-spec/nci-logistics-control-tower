import { notFound } from "next/navigation";
import { isLiveLocationLegallyApproved } from "@/lib/domain/live-location";
import { readTenantPlan } from "@/lib/server/plan-features";
import { resolveEnabledModules, type OptionalModuleKey } from "@/lib/modules";

/**
 * La ubicación en vivo no existe hasta que alguien con criterio legal apruebe su texto y el despliegue declare esa
 * versión en `LIVE_LOCATION_LEGAL_REVIEW` (ADR-073). Vale aunque la empresa tenga la fila del módulo encendida.
 */
export function isModuleLocked(key: OptionalModuleKey): boolean {
  return key === "live_position" && !isLiveLocationLegallyApproved(process.env.LIVE_LOCATION_LEGAL_REVIEW);
}

/**
 * Módulos encendidos según las filas del tenant, sin los que están bloqueados en este despliegue ni los que su plan no
 * incluye (`excluded`, AUTZ-06).
 */
export function resolveAvailableModules(
  rows: ReadonlyArray<{ key: string; enabled: boolean }>,
  excluded: readonly OptionalModuleKey[] = [],
): OptionalModuleKey[] {
  return resolveEnabledModules(rows).filter((key) => !isModuleLocked(key) && !excluded.includes(key));
}

/**
 * Módulos encendidos y módulos que el plan no incluye (el menú los muestra como «No incluido en su plan»). Un módulo
 * bloqueado en este despliegue no aparece en ninguna de las dos listas. El tenant sale siempre del servidor.
 */
export async function getModuleAccess(tenantId: string): Promise<{ enabled: OptionalModuleKey[]; notInPlan: OptionalModuleKey[] }> {
  const { features, access } = await readTenantPlan(tenantId);
  return {
    enabled: resolveAvailableModules(features, access.excludedModules),
    notInPlan: access.excludedModules.filter((key) => !isModuleLocked(key)),
  };
}

/** Módulos opcionales encendidos del tenant (ADR-039) e incluidos en su plan. */
export async function getEnabledModules(tenantId: string): Promise<OptionalModuleKey[]> {
  return (await getModuleAccess(tenantId)).enabled;
}

/** Para páginas: decir «no incluido en su plan» en lugar de un 404 cuando la sección existe pero no se contrató. */
export async function isModuleNotInPlan(tenantId: string, key: OptionalModuleKey): Promise<boolean> {
  return (await getModuleAccess(tenantId)).notInPlan.includes(key);
}

/**
 * Guarda de página y de acción: un módulo apagado o fuera del plan se comporta como una sección inexistente (404)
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
