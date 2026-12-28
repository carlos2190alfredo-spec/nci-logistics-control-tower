import { describe, expect, it } from "vitest";
import type { TenantPlanCode } from "@/generated/prisma";
import { OPTIONAL_MODULE_KEYS } from "@/lib/modules";
import { TENANT_PLANS } from "../../../prisma/plans";
import {
  PLAN_FEATURE_LABEL,
  PLAN_FEATURES,
  PLAN_LIMIT_WAIVERS,
  planFeatureMessage,
  planGrantKey,
  planIncludes,
  resolvePlanAccess,
  type PlanFeature,
  type PlanRow,
} from "./plan-features";

/** La fila que queda en `tenant_plans` para cada plan (mismos valores por defecto que la base). */
function planRow(code: TenantPlanCode): PlanRow {
  const definition = TENANT_PLANS.find((plan) => plan.code === code)!;
  return {
    code,
    name: definition.name,
    portalEnabled: true,
    driverAppEnabled: true,
    notificationsEnabled: true,
    reportsEnabled: definition.reportsEnabled ?? true,
    brandingEnabled: true,
  };
}

const EXCLUDED_FROM_STARTER: PlanFeature[] = ["reports", "finance", "containers", "hazmat", "tracking"];

describe("matriz de planes (decisión del dueño del 2026-12-25)", () => {
  it.each(PLAN_FEATURES)("%s", (feature) => {
    expect(planIncludes(planRow("STARTER"), feature)).toBe(!EXCLUDED_FROM_STARTER.includes(feature));
    for (const code of ["PROFESSIONAL", "ENTERPRISE", "DEMO"] as const) {
      expect(planIncludes(planRow(code), feature), code).toBe(true);
    }
  });

  it.each([
    ["portal", "portalEnabled"],
    ["driver_app", "driverAppEnabled"],
    ["notifications", "notificationsEnabled"],
    ["reports", "reportsEnabled"],
    ["branding", "brandingEnabled"],
  ] as const)("%s se apaga con la columna %s del plan", (feature, column) => {
    expect(planIncludes({ ...planRow("ENTERPRISE"), [column]: false }, feature)).toBe(false);
  });

  it("toda función tiene nombre en español y mensaje de «no incluido»", () => {
    for (const feature of PLAN_FEATURES) {
      expect(planFeatureMessage(feature)).toBe(
        `${PLAN_FEATURE_LABEL[feature]}: no incluido en su plan. Para usarlo, solicite ampliar el plan a NCI Automation.`,
      );
    }
  });
});

describe("resolvePlanAccess", () => {
  const starter = planRow("STARTER");

  it("una empresa Starter normal pierde lo que su plan no incluye, también sus módulos", () => {
    const access = resolvePlanAccess({ plan: starter, isDemo: false, features: [] });
    expect(PLAN_FEATURES.filter((feature) => !access.has(feature))).toEqual(EXCLUDED_FROM_STARTER);
    expect(access.excludedModules).toEqual(["containers", "hazmat", "finance", "tracking", "driver_position", "live_position"]);
    expect(access.hasGrants).toBe(false);
    for (const limit of PLAN_LIMIT_WAIVERS) expect(access.waives(limit)).toBe(false);
  });

  it("la demostración tiene todo con cualquier plan", () => {
    const access = resolvePlanAccess({ plan: starter, isDemo: true, features: [] });
    expect(PLAN_FEATURES.every((feature) => access.has(feature))).toBe(true);
    expect(PLAN_LIMIT_WAIVERS.every((limit) => access.waives(limit))).toBe(true);
    expect(access.excludedModules).toEqual([]);
  });

  it("una concesión conserva solo la función concedida; una apagada no vale", () => {
    const access = resolvePlanAccess({
      plan: starter,
      isDemo: false,
      features: [
        { key: planGrantKey("containers"), enabled: true },
        { key: planGrantKey("finance"), enabled: false },
        // Las copias que se hacían al crear la empresa ya no conceden nada.
        { key: "reports", enabled: true },
      ],
    });
    expect(access.has("containers")).toBe(true);
    expect(access.has("finance")).toBe(false);
    expect(access.has("reports")).toBe(false);
    expect(access.hasGrants).toBe(true);
    expect(access.excludedModules).not.toContain("containers");
  });

  it("sin app del conductor se excluyen la ubicación y la navegación", () => {
    const access = resolvePlanAccess({ plan: { ...planRow("ENTERPRISE"), driverAppEnabled: false }, isDemo: false, features: [] });
    expect(access.excludedModules).toEqual(["driver_position", "live_position", "navigation_links"]);
    expect(access.excludedModules.every((key) => OPTIONAL_MODULE_KEYS.includes(key))).toBe(true);
  });
});
