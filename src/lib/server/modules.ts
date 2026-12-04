import { notFound } from "next/navigation";
import { getDb } from "@/lib/server/db";
import { resolveEnabledModules, type OptionalModuleKey } from "@/lib/modules";

/** Módulos opcionales encendidos del tenant (ADR-039). El tenant sale siempre del servidor. */
export async function getEnabledModules(tenantId: string): Promise<OptionalModuleKey[]> {
  const rows = await getDb().tenantFeature.findMany({
    where: { tenantId, key: { startsWith: "module." } },
    select: { key: true, enabled: true },
  });
  return resolveEnabledModules(rows);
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
