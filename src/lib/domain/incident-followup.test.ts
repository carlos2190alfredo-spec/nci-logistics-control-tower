import { describe, expect, it } from "vitest";
import { canReviewCustomerMessage, isCustomerMessagePending, publishesCustomerMessage } from "@/lib/domain/incident-followup";

describe("mensaje para el cliente (ADR-077)", () => {
  it("el del conductor espera revisión; el de operaciones se publica; sin mensaje no hay nada", () => {
    expect(publishesCustomerMessage("DRIVER", "Vamos tarde")).toBe(false);
    for (const role of ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER", "SAFETY_MANAGER"] as const) {
      expect(publishesCustomerMessage(role, "Vamos tarde"), role).toBe(true);
      expect(publishesCustomerMessage(role, null), role).toBe(false);
    }
  });

  it("pendiente es tener mensaje sin publicar", () => {
    expect(isCustomerMessagePending({ customerMessage: "x", visibleToCustomer: false })).toBe(true);
    expect(isCustomerMessagePending({ customerMessage: "x", visibleToCustomer: true })).toBe(false);
    expect(isCustomerMessagePending({ customerMessage: null, visibleToCustomer: false })).toBe(false);
  });

  it("lo revisa quien hace el seguimiento, no seguridad ni el conductor", () => {
    for (const role of ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER"] as const) expect(canReviewCustomerMessage(role), role).toBe(true);
    expect(canReviewCustomerMessage("SAFETY_MANAGER")).toBe(false);
    expect(canReviewCustomerMessage("DRIVER")).toBe(false);
  });
});
