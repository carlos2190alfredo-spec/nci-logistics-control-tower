import { describe, expect, it } from "vitest";
import {
  OPTIONAL_MODULE_KEYS,
  isOptionalModuleKey,
  moduleFeatureKey,
  newTenantModuleFeatureRows,
  resolveEnabledModules,
  featureDisplayName,
} from "@/lib/modules";

describe("módulos opcionales (ADR-039)", () => {
  const LEGACY_MODULES = ["containers", "hazmat", "maintenance", "compliance", "finance"];
  const PHASE3_MODULES = ["tracking", "driver_position", "live_position"];

  it("sin filas, un tenant existente conserva los módulos que ya usaba", () => {
    expect(resolveEnabledModules([])).toEqual(LEGACY_MODULES);
  });

  it("los módulos de la Fase 3 (comunicación saliente y datos personales) nacen apagados también para tenants existentes", () => {
    const enabled = resolveEnabledModules([]);
    for (const key of PHASE3_MODULES) expect(enabled).not.toContain(key);
    expect([...OPTIONAL_MODULE_KEYS]).toEqual(expect.arrayContaining(PHASE3_MODULES));
  });

  it("los enlaces a Google Maps y Waze (ADR-057) nacen apagados porque sacan un lugar hacia un tercero", () => {
    expect(OPTIONAL_MODULE_KEYS).toContain("navigation_links");
    expect(resolveEnabledModules([])).not.toContain("navigation_links");
  });

  it("un propietario puede encender un módulo de la Fase 3 con una fila explícita", () => {
    expect(resolveEnabledModules([{ key: moduleFeatureKey("tracking"), enabled: true }])).toContain("tracking");
  });

  it("una fila apagada oculta solo ese módulo", () => {
    const enabled = resolveEnabledModules([{ key: moduleFeatureKey("hazmat"), enabled: false }]);
    expect(enabled).not.toContain("hazmat");
    expect(enabled).toContain("containers");
  });

  it("una fila encendida prevalece sobre el valor por defecto", () => {
    expect(resolveEnabledModules([{ key: moduleFeatureKey("finance"), enabled: true }])).toContain("finance");
  });

  it("un tenant nuevo nace con todos los módulos apagados", () => {
    const rows = newTenantModuleFeatureRows();
    expect(rows).toHaveLength(OPTIONAL_MODULE_KEYS.length);
    expect(resolveEnabledModules(rows)).toEqual([]);
  });

  it("ignora claves de funciones que no son módulos (portal, driver_app…)", () => {
    expect(resolveEnabledModules([{ key: "portal", enabled: false }])).toEqual(LEGACY_MODULES);
  });

  it("solo acepta claves conocidas", () => {
    expect(isOptionalModuleKey("hazmat")).toBe(true);
    expect(isOptionalModuleKey("module.hazmat")).toBe(false);
    expect(isOptionalModuleKey("admin")).toBe(false);
  });
});

describe("featureDisplayName (lo que ve la empresa, no la clave técnica)", () => {
  it("nombra los módulos opcionales por su etiqueta", () => {
    expect(featureDisplayName("module.containers")).toBe("Contenedores");
    for (const key of OPTIONAL_MODULE_KEYS) expect(featureDisplayName(moduleFeatureKey(key))).not.toContain("module.");
  });

  it("nombra las funciones del plan y deja la clave si es desconocida", () => {
    expect(featureDisplayName("driver_app")).toBe("App del conductor");
    expect(featureDisplayName("otra_cosa")).toBe("otra_cosa");
  });
});
