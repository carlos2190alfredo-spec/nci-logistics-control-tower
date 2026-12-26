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
 * - fila ausente  → el valor por defecto del módulo: ENCENDIDO para los que ya existían (los tenants
 *   existentes conservan lo que usaban) y APAGADO para los de comunicación saliente, datos personales o
 *   servicios externos (`defaultEnabled: false`: `tracking`, `driver_position`, `live_position`, `navigation_links`);
 * - tenants nuevos → se crean con filas `enabled: false` (`newTenantModuleFeatureRows`).
 *
 * Ocultar un módulo simplifica la experiencia; NO sustituye a los permisos por rol,
 * que siguen validándose en el servidor.
 */

type OptionalModuleDefinition = {
  key: string;
  label: string;
  description: string;
  /** Sin fila en `TenantFeature`: ¿está encendido? Los módulos de la Fase 3 nacen apagados para todos. */
  defaultEnabled: boolean;
};

export const OPTIONAL_MODULES = [
  {
    key: "containers",
    label: "Contenedores",
    description: "Seguimiento de contenedores, sellos y devoluciones de naviera.",
    defaultEnabled: true,
  },
  {
    key: "hazmat",
    label: "Combustible y mercancías peligrosas",
    description: "Cargas reguladas, aprobaciones y documentación de riesgo.",
    defaultEnabled: true,
  },
  {
    key: "maintenance",
    label: "Mantenimiento de flota",
    description: "Órdenes de mantenimiento y programación preventiva.",
    defaultEnabled: true,
  },
  {
    key: "compliance",
    label: "Cumplimiento",
    description: "Vencimientos de licencias, permisos y documentos de la flota.",
    defaultEnabled: true,
  },
  {
    key: "finance",
    label: "Rentabilidad",
    description: "Costos, ingresos y margen por viaje.",
    defaultEnabled: true,
  },
  {
    key: "tracking",
    label: "Seguimiento para el cliente final",
    description:
      "Enlace de seguimiento sin cuenta y correos en hitos (confirmado, en ruta, entregado). Envía correos a terceros solo cuando alguien crea un enlace con un correo.",
    defaultEnabled: false,
  },
  {
    key: "driver_position",
    label: "Posición del conductor al cambiar de estado",
    description:
      "Una lectura puntual de la ubicación al avanzar un viaje, solo con el consentimiento explícito de cada conductor (Ley 81). Sin seguimiento continuo.",
    defaultEnabled: false,
  },
  {
    key: "live_position",
    label: "Ubicación en vivo del conductor",
    description:
      "Posición durante un viaje en curso, solo con el consentimiento de cada conductor y visible solo para el mando de su empresa. Se borra a los 7 días.",
    defaultEnabled: false,
  },
  {
    key: "navigation_links",
    label: "Abrir la ruta en Google Maps o Waze",
    description:
      "Botones en la app del conductor para ir a la recogida o a la entrega. Sin costo ni clave. Al tocarlos, ese lugar se envía a Google o Waze; sus rutas pueden no servir para camiones.",
    defaultEnabled: false,
  },
] as const satisfies readonly OptionalModuleDefinition[];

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
  const defaults = new Map<string, boolean>(OPTIONAL_MODULES.map((module) => [module.key, module.defaultEnabled]));
  return OPTIONAL_MODULE_KEYS.filter((key) => byKey.get(moduleFeatureKey(key)) ?? defaults.get(key) ?? true);
}

/** Filas iniciales de un tenant nuevo: todos los módulos opcionales apagados. */
export function newTenantModuleFeatureRows(): Array<{ key: string; enabled: boolean }> {
  return OPTIONAL_MODULE_KEYS.map((key) => ({ key: moduleFeatureKey(key), enabled: false }));
}

const PLAN_FEATURE_LABEL: Record<string, string> = {
  portal: "Portal del cliente",
  driver_app: "App del conductor",
  notifications: "Notificaciones",
  reports: "Reportes",
  branding: "Branding propio",
  integrations: "Integraciones",
};

/** Nombre visible de una fila `TenantFeature`: la pantalla nunca muestra la clave técnica (`module.containers`). */
export function featureDisplayName(key: string): string {
  return OPTIONAL_MODULES.find((module) => moduleFeatureKey(module.key) === key)?.label ?? PLAN_FEATURE_LABEL[key] ?? key;
}
