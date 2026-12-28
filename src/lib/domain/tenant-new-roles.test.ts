import { describe, expect, it } from "vitest";
import type { TenantRole } from "@/generated/prisma";
import { canReviewCustomerMessage, publishesCustomerMessage } from "@/lib/domain/incident-followup";
import {
  getPermissionsForRole,
  hasPermission,
  tenantHomePath,
  type TenantPermission,
} from "@/lib/domain/tenant-permissions";
import { INVITABLE_ROLES } from "@/lib/server/invitation-rules";

/** La matriz de los roles por área. Si cambia una fila, cambió lo que puede hacer una persona: se decide. */
const OFFICE_VIEW = ["tenant.view", "tenant.catalogs.view"] as const;

const MATRIX: Partial<Record<TenantRole, TenantPermission[]>> = {
  AUDITOR: [
    ...OFFICE_VIEW,
    "tenant.activity.view",
    "tenant.drivers.view",
    "tenant.compliance.view",
    "tenant.containers.view",
    "tenant.hazmat.view",
    "tenant.maintenance.view",
    "tenant.exceptions.view",
    "tenant.finance.view",
  ],
  FINANCE: [
    ...OFFICE_VIEW,
    "tenant.containers.view",
    "tenant.containers.charges",
    "tenant.finance.view",
    "tenant.finance.manage",
  ],
  COMPLIANCE: [
    ...OFFICE_VIEW,
    "tenant.incidents.report",
    "tenant.drivers.view",
    "tenant.compliance.view",
    "tenant.compliance.manage",
    "tenant.compliance.verify",
    "tenant.hazmat.view",
    "tenant.hazmat.manage",
    "tenant.exceptions.view",
  ],
  MAINTENANCE: [...OFFICE_VIEW, "tenant.fleet.manage", "tenant.maintenance.view", "tenant.maintenance.manage"],
  CUSTOMER_SERVICE: [
    ...OFFICE_VIEW,
    "tenant.requests.manage",
    "tenant.incidents.reviewMessage",
    "tenant.tracking.manage",
    "tenant.customers.manage",
  ],
};

describe("roles por área", () => {
  it.each(Object.entries(MATRIX))("%s puede exactamente lo suyo", (role, expected) => {
    expect([...getPermissionsForRole(role as TenantRole)].sort()).toEqual([...expected].sort());
  });

  it("el supervisor puede lo mismo que el gerente de operaciones", () => {
    expect(getPermissionsForRole("SUPERVISOR")).toEqual(getPermissionsForRole("OPERATIONS_MANAGER"));
    expect(hasPermission("SUPERVISOR", "tenant.settings.edit")).toBe(false);
    expect(hasPermission("SUPERVISOR", "tenant.finance.manage")).toBe(false);
  });

  it("el auditor solo tiene permisos de consulta", () => {
    for (const permission of getPermissionsForRole("AUDITOR")) expect(permission).toMatch(/\.view$/);
  });

  it("ninguno administra usuarios, accesos, integraciones ni ajustes", () => {
    for (const role of [...Object.keys(MATRIX), "SUPERVISOR"] as TenantRole[]) {
      for (const permission of getPermissionsForRole(role)) {
        expect(permission, `${role} ${permission}`).not.toMatch(
          /^tenant\.(users|admin|security|integrations|settings|ai)\.|\.portal$/,
        );
      }
      expect(tenantHomePath("acme", role), role).toBe("/t/acme");
      expect(INVITABLE_ROLES, role).toContain(role);
    }
  });

  it("el mensaje de cumplimiento espera revisión; lo revisa quien atiende al cliente", () => {
    expect(publishesCustomerMessage("COMPLIANCE", "Llega tarde")).toBe(false);
    expect(publishesCustomerMessage("SAFETY_MANAGER", "Llega tarde")).toBe(true);
    expect(publishesCustomerMessage("DRIVER", "Llega tarde")).toBe(false);
    expect(canReviewCustomerMessage("CUSTOMER_SERVICE")).toBe(true);
    expect(canReviewCustomerMessage("COMPLIANCE")).toBe(false);
  });
});
