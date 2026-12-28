import { getRolesForPermission, type TenantPermission } from "@/lib/domain/tenant-permissions";
import { readFileSync } from "node:fs";
import path from "node:path";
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

  it("el enlace del portal queda marcado para mostrarse solo a quien tiene acceso al portal", () => {
    const items = getTenantNavGroups("acme", "TENANT_OWNER").flatMap((group) => group.items);
    expect(items.filter((item) => item.portalOnly).map((item) => item.href)).toEqual(["/t/acme/portal"]);
  });

  it("solo el menú existente contiene «portal cliente» (los E2E exigen un único enlace)", () => {
    const matches = labels("TENANT_OWNER").filter((label) => label.toLowerCase().includes("portal cliente"));
    expect(matches).toEqual(["Portal cliente"]);
  });

  it("«Viajes activos» es exacto para que /trips/new no marque dos ítems", () => {
    const trips = getTenantNavGroups("acme", "TENANT_OWNER").flatMap((group) => group.items).find((item) => item.label === "Viajes activos");
    expect(trips && "exact" in trips ? trips.exact : false).toBe(true);
  });

  it("la navegación tiene una sola estructura: las seis secciones operativas y después las de administración", () => {
    const titles = (role: TenantRole) => getTenantNavGroups("acme", role).map((group) => group.title);
    const operational = ["Hoy", "Viajes", "Clientes", "Flota y conductores", "Dinero", "Configuración"];
    expect(titles("TENANT_OWNER")).toEqual([...operational, "Administración", "Inteligencia"]);
    expect(titles("TENANT_ADMIN")).toEqual([...operational, "Administración", "Inteligencia"]);
    expect(titles("OPERATIONS_MANAGER")).toContain("Inteligencia");
    for (const role of ["OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER"] as const) {
      expect(titles(role), role).not.toContain("Administración");
    }
    for (const role of ["DISPATCHER", "SAFETY_MANAGER", "DRIVER"] as const) expect(titles(role), role).not.toContain("Inteligencia");
  });

  // El menú no autoriza nada: aquí se comprueba que ofrece cada pantalla de administración exactamente a los
  // roles que su página ya admite en el servidor (ADR-080).
  it("cada enlace de administración coincide con el permiso que exige su página", () => {
    const roles: TenantRole[] = [
      "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER", "DRIVER",
      "SUPERVISOR", "FINANCE", "COMPLIANCE", "MAINTENANCE", "CUSTOMER_SERVICE", "AUDITOR",
    ];
    const adminLinks = new Set(
      roles.flatMap((role) => getTenantNavGroups("acme", role).flatMap((group) => group.items.map((item) => item.href))).filter((href) => href.startsWith("/t/acme/admin")),
    );
    expect(adminLinks.size).toBeGreaterThanOrEqual(10);
    for (const href of adminLinks) {
      const file = path.resolve(__dirname, "../../app/t/[tenantSlug]", `.${href.slice("/t/acme".length)}`, "page.tsx");
      const guard = /requireTenantPermission\(tenantSlug,\s*"([a-zA-Z.]+)"\)/.exec(readFileSync(file, "utf8"));
      expect(guard, href).not.toBeNull();
      const allowed = getRolesForPermission(guard![1] as TenantPermission);
      const offered = roles.filter((role) => getTenantNavGroups("acme", role).some((group) => group.items.some((item) => item.href === href)));
      expect(offered.sort(), href).toEqual(allowed.sort());
    }
  });

  // AUTZ-07: el menú completo de cada rol. Si cambia, cambió quién ve qué.
  const OPERATIONS_START = ["Resumen", "Solicitudes", "Incidencias", "Viajes activos"];
  const ACCOUNT = ["Panel de administración", "Usuarios", "Invitaciones", "Seguridad de la empresa", "Auditoría"];
  const INTELLIGENCE = ["Copiloto IA", "Operaciones IA", "Recomendaciones", "Feedback"];
  const CATALOG_SETTINGS = ["Lugares", "Tipos de servicio", "Actividad"];
  const ADMIN_MENU = [
    ...OPERATIONS_START, "Ubicación en vivo", "Contenedores", "Combustible / Hazmat", "Historial",
    "Clientes", "Portal cliente", "Flota", "Conductores", "Mantenimiento", "Cumplimiento",
    "Rentabilidad", "Tarifas y facturación", ...CATALOG_SETTINGS, "Configuración", ...ACCOUNT, ...INTELLIGENCE,
  ];
  it.each<[TenantRole, string[]]>([
    ["TENANT_OWNER", [...ADMIN_MENU.slice(0, 4), "Nuevo viaje", ...ADMIN_MENU.slice(4, 14), "App del conductor", ...ADMIN_MENU.slice(14)]],
    ["TENANT_ADMIN", ADMIN_MENU],
    ["OPERATIONS_MANAGER", [
      ...OPERATIONS_START, "Nuevo viaje", "Ubicación en vivo", "Contenedores", "Combustible / Hazmat", "Historial",
      "Clientes", "Portal cliente", "Flota", "Conductores", "Mantenimiento", "Cumplimiento", ...CATALOG_SETTINGS, ...INTELLIGENCE,
    ]],
    ["DISPATCHER", [
      ...OPERATIONS_START, "Nuevo viaje", "Contenedores", "Combustible / Hazmat", "Historial",
      "Clientes", "Portal cliente", "Flota", "App del conductor", ...CATALOG_SETTINGS,
    ]],
    ["SAFETY_MANAGER", [
      ...OPERATIONS_START, "Contenedores", "Combustible / Hazmat", "Historial",
      "Clientes", "Portal cliente", "Flota", "Mantenimiento", "Cumplimiento", ...CATALOG_SETTINGS,
    ]],
    ["DRIVER", ["App del conductor"]],
    ["SUPERVISOR", [
      ...OPERATIONS_START, "Nuevo viaje", "Ubicación en vivo", "Contenedores", "Combustible / Hazmat", "Historial",
      "Clientes", "Portal cliente", "Flota", "Conductores", "Mantenimiento", "Cumplimiento", ...CATALOG_SETTINGS, ...INTELLIGENCE,
    ]],
    ["FINANCE", [...OPERATIONS_START, "Contenedores", "Historial", "Clientes", "Portal cliente", "Flota", "Rentabilidad", "Tarifas y facturación", ...CATALOG_SETTINGS]],
    ["COMPLIANCE", [
      ...OPERATIONS_START, "Combustible / Hazmat", "Historial", "Clientes", "Portal cliente", "Flota", "Conductores", "Cumplimiento", ...CATALOG_SETTINGS,
    ]],
    ["MAINTENANCE", [...OPERATIONS_START, "Historial", "Clientes", "Portal cliente", "Flota", "Mantenimiento", ...CATALOG_SETTINGS]],
    ["CUSTOMER_SERVICE", [...OPERATIONS_START, "Historial", "Clientes", "Portal cliente", "Flota", ...CATALOG_SETTINGS]],
    ["AUDITOR", [
      ...OPERATIONS_START, "Contenedores", "Combustible / Hazmat", "Historial", "Clientes", "Portal cliente", "Flota", "Conductores",
      "Mantenimiento", "Cumplimiento", "Rentabilidad", "Tarifas y facturación", ...CATALOG_SETTINGS, "Auditoría",
    ]],
  ])("menú completo de %s", (role, expected) => {
    expect(labels(role)).toEqual(expected);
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
