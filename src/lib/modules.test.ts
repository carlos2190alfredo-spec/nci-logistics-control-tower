import { describe, expect, it } from "vitest";
import {
  OPTIONAL_MODULE_KEYS,
  isOptionalModuleKey,
  moduleFeatureKey,
  newTenantModuleFeatureRows,
  resolveEnabledModules,
} from "@/lib/modules";

describe("módulos opcionales (ADR-039)", () => {
  it("sin filas, un tenant existente conserva todos los módulos", () => {
    expect(resolveEnabledModules([])).toEqual([...OPTIONAL_MODULE_KEYS]);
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
    expect(resolveEnabledModules([{ key: "portal", enabled: false }])).toEqual([...OPTIONAL_MODULE_KEYS]);
  });

  it("solo acepta claves conocidas", () => {
    expect(isOptionalModuleKey("hazmat")).toBe(true);
    expect(isOptionalModuleKey("module.hazmat")).toBe(false);
    expect(isOptionalModuleKey("admin")).toBe(false);
  });
});
