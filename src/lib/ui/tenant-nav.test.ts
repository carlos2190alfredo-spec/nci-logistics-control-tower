import { describe, expect, it } from "vitest";
import type { TenantRole } from "@/generated/prisma";
import { getTenantNavGroups } from "@/lib/ui/tenant-nav";

const labels = (role: TenantRole) =>
  getTenantNavGroups("acme", role).flatMap((group) => group.items.map((item) => item.label));

describe("getTenantNavGroups (ADR-038)", () => {
  it("el propietario y operaciones ven los catálogos, Nuevo viaje y Conductores", () => {
    for (const role of ["TENANT_OWNER", "OPERATIONS_MANAGER"] as const) {
      expect(labels(role), role).toEqual(
        expect.arrayContaining(["Nuevo viaje", "Clientes", "Flota", "Lugares", "Tipos de servicio", "Conductores"]),
      );
    }
  });

  it("el administrador gestiona catálogos pero no crea viajes (igual que hoy no asigna ni convierte)", () => {
    const admin = labels("TENANT_ADMIN");
    expect(admin).toContain("Clientes");
    expect(admin).not.toContain("Nuevo viaje");
  });

  it("el despachador crea viajes y ve los catálogos, sin Conductores", () => {
    const dispatcher = labels("DISPATCHER");
    expect(dispatcher).toContain("Nuevo viaje");
    expect(dispatcher).toContain("Clientes");
    expect(dispatcher).not.toContain("Conductores");
  });

  it("el conductor no ve ninguno de los ítems nuevos", () => {
    const driver = labels("DRIVER");
    for (const label of ["Nuevo viaje", "Clientes", "Flota", "Lugares", "Tipos de servicio", "Conductores"]) {
      expect(driver).not.toContain(label);
    }
  });

  it("solo el menú existente contiene «portal cliente» (los E2E exigen un único enlace)", () => {
    const matches = labels("TENANT_OWNER").filter((label) => label.toLowerCase().includes("portal cliente"));
    expect(matches).toEqual(["Portal cliente"]);
  });

  it("«Viajes activos» es exacto para que /trips/new no marque dos ítems", () => {
    const trips = getTenantNavGroups("acme", "TENANT_OWNER").flatMap((group) => group.items).find((item) => item.label === "Viajes activos");
    expect(trips && "exact" in trips ? trips.exact : false).toBe(true);
  });

  it("la navegación tiene una sola estructura: Hoy · Viajes · Clientes · Flota y conductores · Dinero · Configuración", () => {
    const titles = getTenantNavGroups("acme", "TENANT_OWNER").map((group) => group.title);
    expect(titles).toEqual(["Hoy", "Viajes", "Clientes", "Flota y conductores", "Dinero", "Configuración"]);
  });

  it("no queda ningún grupo vacío para el conductor", () => {
    for (const group of getTenantNavGroups("acme", "DRIVER")) expect(group.items.length).toBeGreaterThan(0);
  });

  it("los módulos opcionales quedan etiquetados para poder apagarlos", () => {
    const items = getTenantNavGroups("acme", "TENANT_OWNER").flatMap((group) => group.items);
    const byLabel = Object.fromEntries(items.map((item) => [item.label, item.module]));
    expect(byLabel["Contenedores"]).toBe("containers");
    expect(byLabel["Ubicación en vivo"]).toBe("live_position");
    expect(byLabel["Combustible / Hazmat"]).toBe("hazmat");
    expect(byLabel["Mantenimiento"]).toBe("maintenance");
    expect(byLabel["Cumplimiento"]).toBe("compliance");
    expect(byLabel["Rentabilidad"]).toBe("finance");
    expect(byLabel["Tarifas y facturación"]).toBe("finance");
    expect(byLabel["Viajes activos"]).toBeUndefined();
  });

  it("cada ruta del menú aparece una sola vez", () => {
    const hrefs = getTenantNavGroups("acme", "TENANT_OWNER").flatMap((group) => group.items.map((item) => item.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("«Tarifas y facturación» solo lo ven quienes tienen permiso de finanzas (ADR-042)", () => {
    const labels = (role: Parameters<typeof getTenantNavGroups>[1]) => getTenantNavGroups("acme", role).flatMap((g) => g.items.map((i) => i.label));
    for (const role of ["TENANT_OWNER", "TENANT_ADMIN"] as const) expect(labels(role)).toContain("Tarifas y facturación");
    for (const role of ["DISPATCHER", "DRIVER", "OPERATIONS_MANAGER", "SAFETY_MANAGER"] as const) expect(labels(role)).not.toContain("Tarifas y facturación");
  });

  it("la barra inferior móvil (ADR-056) sale de los grupos con etiqueta corta: cuatro, y el resto va en «Más»", () => {
    const groups = getTenantNavGroups("acme", "TENANT_OWNER");
    expect(groups.filter((group) => group.shortLabel).map((group) => group.shortLabel)).toEqual(["Hoy", "Viajes", "Clientes", "Flota"]);
    // Dinero y Configuración no ocupan pestaña: se alcanzan desde «Más».
    expect(groups.find((group) => group.title === "Dinero")?.shortLabel).toBeUndefined();
  });
});
