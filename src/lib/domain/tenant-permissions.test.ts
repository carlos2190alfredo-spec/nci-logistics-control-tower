import { describe, expect, it } from "vitest";
import type { TenantRole } from "@/generated/prisma";
import {
  MFA_REQUIRED_TENANT_ROLES,
  evaluateTenantAccess,
  getRolesForPermission,
  hasPermission,
  tenantAccessRedirect,
  tenantHomePath,
} from "@/lib/domain/tenant-permissions";

const ALL_ROLES: TenantRole[] = [
  "TENANT_OWNER",
  "TENANT_ADMIN",
  "OPERATIONS_MANAGER",
  "DISPATCHER",
  "SAFETY_MANAGER",
  "DRIVER",
];

const base = { tenantActive: true, hasCustomerMembership: false, mfaVerified: true } as const;

describe("tenant home and operations view (AT-03)", () => {
  it("never gives the control center (tenant.view) to the driver", () => {
    expect(hasPermission("DRIVER", "tenant.view")).toBe(false);
    expect(getRolesForPermission("tenant.view")).not.toContain("DRIVER");
  });

  it("sends the driver to their app and everyone else with tenant.view to the control center", () => {
    expect(tenantHomePath("acme", "DRIVER")).toBe("/t/acme/driver");
    for (const role of ALL_ROLES.filter((r) => r !== "DRIVER")) {
      expect(tenantHomePath("acme", role), role).toBe("/t/acme");
    }
  });

  it("never redirects a denied role to a page it cannot open (no redirect loops)", () => {
    for (const role of ALL_ROLES) {
      const target = tenantAccessRedirect("ROLE_DENIED", "acme", role);
      if (target === "/t/acme") expect(hasPermission(role, "tenant.view"), role).toBe(true);
      if (target === "/t/acme/driver") expect(role).toBe("DRIVER");
    }
  });
});

describe("evaluateTenantAccess (AT-04)", () => {
  it("denies every role when the tenant is not ACTIVE", () => {
    for (const role of ALL_ROLES) {
      expect(evaluateTenantAccess({ ...base, tenantActive: false, role })).toEqual({
        ok: false,
        reason: "TENANT_INACTIVE",
      });
    }
  });

  it("denies users without membership and routes portal customers to the portal", () => {
    expect(evaluateTenantAccess({ ...base, role: null })).toEqual({ ok: false, reason: "NO_MEMBERSHIP" });
    expect(evaluateTenantAccess({ ...base, role: null, hasCustomerMembership: true })).toEqual({
      ok: false,
      reason: "CUSTOMER_ONLY",
    });
    expect(tenantAccessRedirect("CUSTOMER_ONLY", "acme", null)).toBe("/t/acme/portal");
    expect(tenantAccessRedirect("NO_MEMBERSHIP", "acme", null)).toBe("/login");
    expect(tenantAccessRedirect("TENANT_INACTIVE", "acme", null)).toBe("/inicio");
  });

  it("requires verified MFA for owner and admin, and for none of the other previous roles", () => {
    expect([...MFA_REQUIRED_TENANT_ROLES].sort()).toEqual(["AUDITOR", "FINANCE", "TENANT_ADMIN", "TENANT_OWNER"]);
    for (const role of ALL_ROLES) {
      const decision = evaluateTenantAccess({ ...base, role, mfaVerified: false });
      if (MFA_REQUIRED_TENANT_ROLES.includes(role)) {
        expect(decision, role).toEqual({ ok: false, reason: "MFA_REQUIRED" });
      } else {
        expect(decision, role).toEqual({ ok: true });
      }
    }
    expect(evaluateTenantAccess({ ...base, role: "TENANT_OWNER", mfaVerified: true })).toEqual({ ok: true });
    expect(tenantAccessRedirect("MFA_REQUIRED", "acme", "TENANT_OWNER")).toBe("/account/security/mfa/setup");
  });

  it("enforces the allowed roles before the MFA check", () => {
    const allowed = getRolesForPermission("tenant.view");
    expect(evaluateTenantAccess({ ...base, role: "DRIVER", allowedRoles: allowed })).toEqual({
      ok: false,
      reason: "ROLE_DENIED",
    });
    expect(evaluateTenantAccess({ ...base, role: "DISPATCHER", allowedRoles: allowed })).toEqual({ ok: true });
    expect(
      evaluateTenantAccess({ ...base, role: "TENANT_ADMIN", allowedRoles: ["DRIVER"], mfaVerified: false }),
    ).toEqual({
      ok: false,
      reason: "ROLE_DENIED",
    });
  });

  it("accepts any tenant role when no role list is given", () => {
    for (const role of ALL_ROLES.filter((r) => !MFA_REQUIRED_TENANT_ROLES.includes(r))) {
      expect(evaluateTenantAccess({ ...base, role }), role).toEqual({ ok: true });
    }
  });
});

describe("catalog and trip creation permissions (ADR-038)", () => {
  it("lets every role with the operations view read the catalogs, and nobody else", () => {
    expect([...getRolesForPermission("tenant.catalogs.view")].sort()).toEqual(
      [...getRolesForPermission("tenant.view")].sort(),
    );
    expect(hasPermission("DRIVER", "tenant.catalogs.view")).toBe(false);
  });

  it("restricts catalog management to owner, admin and operations manager", () => {
    expect([...getRolesForPermission("tenant.catalogs.manage")].sort()).toEqual(
      ["OPERATIONS_MANAGER", "SUPERVISOR", "TENANT_ADMIN", "TENANT_OWNER"].sort(),
    );
    for (const role of ["DISPATCHER", "SAFETY_MANAGER", "DRIVER"] as const) {
      expect(hasPermission(role, "tenant.catalogs.manage"), role).toBe(false);
    }
  });

  it("keeps the management of portal (external) users to the MFA-protected roles", () => {
    const roles = getRolesForPermission("tenant.customers.portal");
    expect(roles.length).toBeGreaterThan(0);
    for (const role of roles) expect(MFA_REQUIRED_TENANT_ROLES, role).toContain(role);
  });

  it("lets only the roles that already convert requests create trips", () => {
    // Atención al cliente confirma solicitudes, pero no crea viajes sueltos.
    expect(getRolesForPermission("tenant.trips.create").sort()).toEqual(
      getRolesForPermission("tenant.requests.manage").filter((role) => role !== "CUSTOMER_SERVICE").sort(),
    );
    for (const role of ["TENANT_ADMIN", "SAFETY_MANAGER", "DRIVER"] as const) {
      expect(hasPermission(role, "tenant.trips.create"), role).toBe(false);
    }
  });

  it("never grants any of the new permissions to the driver", () => {
    for (const permission of [
      "tenant.catalogs.view",
      "tenant.catalogs.manage",
      "tenant.customers.portal",
      "tenant.trips.create",
    ] as const) {
      expect(hasPermission("DRIVER", permission), permission).toBe(false);
    }
  });
});

describe("seguimiento y posición del conductor (ADR-043, ADR-044)", () => {
  it("crear enlaces de seguimiento y avisar a un tercero es de los roles de despacho, nunca del conductor ni de seguridad", () => {
    expect([...getRolesForPermission("tenant.tracking.manage")].sort()).toEqual(
      ["CUSTOMER_SERVICE", "DISPATCHER", "OPERATIONS_MANAGER", "SUPERVISOR", "TENANT_ADMIN", "TENANT_OWNER"].sort(),
    );
    for (const role of ["SAFETY_MANAGER", "DRIVER"] as const) {
      expect(hasPermission(role, "tenant.tracking.manage"), role).toBe(false);
    }
  });

  it("la posición del conductor (dato personal) solo la ve el mando: ni despachadores, ni seguridad, ni conductores", () => {
    expect([...getRolesForPermission("tenant.driverPosition.view")].sort()).toEqual(
      ["OPERATIONS_MANAGER", "SUPERVISOR", "TENANT_ADMIN", "TENANT_OWNER"].sort(),
    );
    for (const role of ["DISPATCHER", "SAFETY_MANAGER", "DRIVER"] as const) {
      expect(hasPermission(role, "tenant.driverPosition.view"), role).toBe(false);
    }
  });
});

describe("tenant.livePosition.view (ADR-073)", () => {
  it("la ubicación en vivo (dato personal) solo la ve el mando: ni despachadores, ni seguridad, ni conductores", () => {
    expect([...getRolesForPermission("tenant.livePosition.view")].sort()).toEqual(["OPERATIONS_MANAGER", "SUPERVISOR", "TENANT_ADMIN", "TENANT_OWNER"]);
    for (const role of ["DISPATCHER", "SAFETY_MANAGER", "DRIVER"] as const) {
      expect(hasPermission(role, "tenant.livePosition.view"), role).toBe(false);
    }
  });
});

describe("tenant.evidence.view (ADR-059)", () => {
  it("solo el mando operativo abre fotos y firma de la entrega", () => {
    expect(getRolesForPermission("tenant.evidence.view").sort()).toEqual(["OPERATIONS_MANAGER", "SUPERVISOR", "TENANT_ADMIN", "TENANT_OWNER"]);
    // Quien aprueba o rechaza debe poder ver lo que revisa.
    for (const role of ["TENANT_OWNER", "OPERATIONS_MANAGER"] as const) expect(hasPermission(role, "tenant.evidence.view"), role).toBe(true);
  });
});
