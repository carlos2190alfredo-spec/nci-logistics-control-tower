/**
 * Qué incluye el plan de cada empresa (AUTZ-06, ADR-084).
 *
 * El permiso (`tenant-permissions.ts`) dice QUIÉN puede; esto dice QUÉ se contrató. Se comprueban por separado.
 * Se lee siempre el plan ACTUAL de la empresa: cambiar de plan vale en la siguiente petición. Las copias
 * `TenantFeature` que se hacían al crear la empresa ya no se consultan.
 *
 * Tienen todo, sin mirar el plan:
 * - las empresas de demostración (`isDemo`);
 * - la función concedida con una fila `TenantFeature` `grant.<función>` (las empresas que ya existían el
 *   2026-12-26 las recibieron en la migración `plan_features`).
 *
 * Nunca depende del plan: el comprobante de entrega, los correos de contraseña, verificación e invitación, y
 * vaciar lo que un teléfono tenga pendiente de enviar.
 *
 * Módulo SIN "use server": no es un endpoint. El tenant llega siempre verificado por el servidor.
 */
import type { PrismaClient, TenantPlanCode } from "@/generated/prisma";
import { OPTIONAL_MODULE_KEYS, type OptionalModuleKey } from "@/lib/modules";
import { getDb } from "@/lib/server/db";
import type { Tx } from "@/lib/server/trip-creation";

export const PLAN_FEATURES = [
  "portal",
  "driver_app",
  "notifications",
  "reports",
  "finance",
  "containers",
  "hazmat",
  "tracking",
  "branding",
] as const;

export type PlanFeature = (typeof PLAN_FEATURES)[number];

/** Topes de plan de los que se puede eximir a una empresa. Vehículos y clientes se aplican a todas. */
export const PLAN_LIMIT_WAIVERS = ["users", "drivers"] as const;

export type PlanLimitWaiver = (typeof PLAN_LIMIT_WAIVERS)[number];

export const PLAN_FEATURE_LABEL: Record<PlanFeature, string> = {
  portal: "Portal del cliente",
  driver_app: "App del conductor",
  notifications: "Avisos",
  reports: "Reportes PDF",
  finance: "Rentabilidad y facturación",
  containers: "Contenedores",
  hazmat: "Combustible y carga peligrosa",
  tracking: "Seguimiento y ubicación",
  branding: "Marca propia y logotipo",
};

const GRANT_PREFIX = "grant.";

export function planGrantKey(name: PlanFeature | PlanLimitWaiver): string {
  return `${GRANT_PREFIX}${name}`;
}

/** Funciones que se encienden o apagan en la fila del plan (`tenant_plans`). */
export type PlanRow = {
  code: TenantPlanCode;
  name: string;
  portalEnabled: boolean;
  driverAppEnabled: boolean;
  notificationsEnabled: boolean;
  reportsEnabled: boolean;
  brandingEnabled: boolean;
};

const PLAN_COLUMN = {
  portal: "portalEnabled",
  driver_app: "driverAppEnabled",
  notifications: "notificationsEnabled",
  reports: "reportsEnabled",
  // Solo impide cambiar la marca: la ya guardada se sigue viendo (ADR-086).
  branding: "brandingEnabled",
} as const satisfies Partial<Record<PlanFeature, keyof PlanRow>>;

/** Funciones sin columna en `tenant_plans`: lo que cada plan NO incluye (decisión del dueño del 2026-12-25). */
const NOT_IN_PLAN: Partial<Record<TenantPlanCode, readonly PlanFeature[]>> = {
  STARTER: ["finance", "containers", "hazmat", "tracking"],
};

/** La matriz de planes: ¿el plan incluye la función? No mira demostración ni concesiones. */
export function planIncludes(plan: PlanRow, feature: PlanFeature): boolean {
  if (NOT_IN_PLAN[plan.code]?.includes(feature)) return false;
  return feature in PLAN_COLUMN ? plan[PLAN_COLUMN[feature as keyof typeof PLAN_COLUMN]] : true;
}

/** Módulos opcionales y las funciones de plan que necesitan. Los que no salen aquí van en todos los planes. */
const MODULE_REQUIRES: Partial<Record<OptionalModuleKey, readonly PlanFeature[]>> = {
  containers: ["containers"],
  hazmat: ["hazmat"],
  finance: ["finance"],
  tracking: ["tracking"],
  driver_position: ["tracking", "driver_app"],
  live_position: ["tracking", "driver_app"],
  navigation_links: ["driver_app"],
};

export type PlanAccess = {
  planName: string;
  planCode: TenantPlanCode;
  isDemo: boolean;
  /** Alguna concesión vigente: la empresa conserva funciones que su plan actual no le daría. */
  hasGrants: boolean;
  has: (feature: PlanFeature) => boolean;
  /** `true`: a esta empresa no se le aplica ese tope. */
  waives: (limit: PlanLimitWaiver) => boolean;
  /** Módulos opcionales que su plan no incluye. */
  excludedModules: OptionalModuleKey[];
};

/** Función pura: la usan el servidor y las pruebas. */
export function resolvePlanAccess(input: {
  plan: PlanRow;
  isDemo: boolean;
  features: ReadonlyArray<{ key: string; enabled: boolean }>;
}): PlanAccess {
  const { plan, isDemo } = input;
  const grants = new Set(
    input.features.filter((row) => row.enabled && row.key.startsWith(GRANT_PREFIX)).map((row) => row.key),
  );
  const has = (feature: PlanFeature) => isDemo || grants.has(planGrantKey(feature)) || planIncludes(plan, feature);
  return {
    planName: plan.name,
    planCode: plan.code,
    isDemo,
    hasGrants: grants.size > 0,
    has,
    waives: (limit) => isDemo || grants.has(planGrantKey(limit)),
    excludedModules: OPTIONAL_MODULE_KEYS.filter((key) => !(MODULE_REQUIRES[key] ?? []).every(has)),
  };
}

export type PlanAccessDb = Pick<Tx | PrismaClient, "tenant">;

/** Plan actual de la empresa y lo que conserva. `features` trae todas sus filas (módulos incluidos). */
export async function readTenantPlan(tenantId: string, db: PlanAccessDb = getDb()) {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      isDemo: true,
      plan: {
        select: {
          code: true,
          name: true,
          portalEnabled: true,
          driverAppEnabled: true,
          notificationsEnabled: true,
          reportsEnabled: true,
          brandingEnabled: true,
        },
      },
      features: { select: { key: true, enabled: true } },
    },
  });
  if (!tenant) throw new Error("No se encontró la empresa para comprobar su plan.");
  return { features: tenant.features, access: resolvePlanAccess(tenant) };
}

export async function getPlanAccess(tenantId: string, db?: PlanAccessDb): Promise<PlanAccess> {
  return (await readTenantPlan(tenantId, db)).access;
}

export async function hasPlanFeature(tenantId: string, feature: PlanFeature): Promise<boolean> {
  return (await getPlanAccess(tenantId)).has(feature);
}

export function planFeatureMessage(feature: PlanFeature): string {
  return `${PLAN_FEATURE_LABEL[feature]}: no incluido en su plan. Para usarlo, solicite ampliar el plan a NCI Automation.`;
}
