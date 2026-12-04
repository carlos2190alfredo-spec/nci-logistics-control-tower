/**
 * Módulos opcionales del tenant (Fase 2, ADR-039).
 *
 * Un módulo opcional es una sección completa que no todas las empresas necesitan
 * (contenedores, combustible/hazmat, mantenimiento, cumplimiento, rentabilidad).
 * Se enciende o apaga por tenant con una fila `TenantFeature` cuya clave es
 * `module.<key>`. Archivo puro: lo usan el menú (cliente), las pruebas y el servidor.
 *
 * Resolución (sin migración de datos):
 * - fila presente → manda `enabled`;
 * - fila ausente  → módulo ENCENDIDO (los tenants existentes conservan lo que ya usaban);
 * - tenants nuevos → se crean con filas `enabled: false` (`newTenantModuleFeatureRows`).
 *
 * Ocultar un módulo simplifica la experiencia; NO sustituye a los permisos por rol,
 * que siguen validándose en el servidor.
 */

export const OPTIONAL_MODULES = [
  {
    key: "containers",
    label: "Contenedores",
    description: "Seguimiento de contenedores, sellos y devoluciones de naviera.",
  },
  {
    key: "hazmat",
    label: "Combustible y mercancías peligrosas",
    description: "Cargas reguladas, aprobaciones y documentación de riesgo.",
  },
  {
    key: "maintenance",
    label: "Mantenimiento de flota",
    description: "Órdenes de mantenimiento y programación preventiva.",
  },
  {
    key: "compliance",
    label: "Cumplimiento",
    description: "Vencimientos de licencias, permisos y documentos de la flota.",
  },
  {
    key: "finance",
    label: "Rentabilidad",
    description: "Costos, ingresos y margen por viaje.",
  },
] as const;

export type OptionalModuleKey = (typeof OPTIONAL_MODULES)[number]["key"];

export const OPTIONAL_MODULE_KEYS: readonly OptionalModuleKey[] = OPTIONAL_MODULES.map((module) => module.key);

const PREFIX = "module.";

export function moduleFeatureKey(key: OptionalModuleKey): string {
  return `${PREFIX}${key}`;
}

export function isOptionalModuleKey(value: string): value is OptionalModuleKey {
  return (OPTIONAL_MODULE_KEYS as readonly string[]).includes(value);
}

/** Calcula los módulos encendidos a partir de las filas `TenantFeature` del tenant. */
export function resolveEnabledModules(rows: ReadonlyArray<{ key: string; enabled: boolean }>): OptionalModuleKey[] {
  const byKey = new Map(rows.map((row) => [row.key, row.enabled]));
  return OPTIONAL_MODULE_KEYS.filter((key) => byKey.get(moduleFeatureKey(key)) ?? true);
}

/** Filas iniciales de un tenant nuevo: todos los módulos opcionales apagados. */
export function newTenantModuleFeatureRows(): Array<{ key: string; enabled: boolean }> {
  return OPTIONAL_MODULE_KEYS.map((key) => ({ key: moduleFeatureKey(key), enabled: false }));
}
