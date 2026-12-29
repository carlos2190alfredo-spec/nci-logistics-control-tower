import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SEG-08 (ADR-078). La prueba de fondo está en `tests/db/recent-identity.db.test.ts`, que la integración continua no
 * ejecuta; esta vigila en CI la regla y que ninguna acción delicada pierda la comprobación.
 */
const mocks = vi.hoisted(() => ({
  session: null as null | { id: string; userId: string; authLevel: string },
  recent: vi.fn<(userId: string, sessionId: string) => Promise<boolean>>(),
  mfa: false,
  passkeys: 0,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/server/auth", () => ({ getCurrentSession: async () => mocks.session }));
vi.mock("@/lib/server/mfa", () => ({ hasRecentIdentity: mocks.recent, userHasMfaActive: async () => mocks.mfa }));
vi.mock("@/lib/server/passkeys", () => ({ countPasskeys: async () => mocks.passkeys }));

import { requireRecentIdentity } from "@/lib/server/recent-identity";

beforeEach(() => {
  mocks.session = { id: "sesion-1", userId: "persona-1", authLevel: "MFA_VERIFIED" };
  mocks.recent.mockReset().mockResolvedValue(false);
  mocks.mfa = false;
  mocks.passkeys = 0;
});

describe("requireRecentIdentity", () => {
  it("deja pasar si ESTA sesión confirmó hace poco", async () => {
    mocks.recent.mockResolvedValue(true);
    expect(await requireRecentIdentity()).toBeNull();
    expect(mocks.recent).toHaveBeenCalledWith("persona-1", "sesion-1");
  });

  it.each([
    { mfa: false, passkeys: 0, methods: { mfa: false, passkey: false } },
    { mfa: true, passkeys: 0, methods: { mfa: true, passkey: false } },
    { mfa: true, passkeys: 2, methods: { mfa: true, passkey: true } },
    // Una llave sin segundo factor activo no se ofrece: sin código no hay llave (ADR-074).
    { mfa: false, passkeys: 1, methods: { mfa: false, passkey: false } },
  ])("si no, rechaza y dice con qué confirmar (mfa $mfa, llaves $passkeys)", async ({ mfa, passkeys, methods }) => {
    mocks.mfa = mfa;
    mocks.passkeys = passkeys;
    expect(await requireRecentIdentity()).toEqual({ status: "error", message: expect.stringContaining("confirme que es usted"), reauth: methods });
  });

  it("sin sesión completa no hay nada que confirmar", async () => {
    mocks.session = null;
    await expect(requireRecentIdentity()).rejects.toThrow("REDIRECT:/login");
    mocks.session = { id: "sesion-1", userId: "persona-1", authLevel: "PARTIAL_MFA_PENDING" };
    await expect(requireRecentIdentity()).rejects.toThrow("REDIRECT:/login");
  });
});

/** El inventario de ADR-078: si una acción entra o sale de aquí, se decide en el ADR. */
const GATED: Record<string, string[]> = {
  "tenant-user-actions": ["createTenantUserAction", "updateTenantUserAction", "toggleMembershipAction"],
  "invitation-actions": ["createInvitation", "resendInvitation"],
  "customer-user-actions": ["createCustomerUserAction", "setCustomerAccessActiveAction"],
  "tenant-actions": ["createTenantFullAction", "changeTenantStatusAction", "changeTenantPlanAction", "changeSubscriptionStatusAction"],
  "integration-actions": ["saveIntegrationConfigAction", "toggleIntegrationAction"],
  "ai-actions": ["setExternalAiConsentAction", "toggleAiSettingAction"],
  "finance-actions": ["voidFinancialEntryAction"],
  "billing-actions": ["annulBillingMarkAction"],
  actions: ["transitionTripAction"],
  "maintenance-actions": ["transitionMaintenanceOrderAction"],
  "mfa-actions": ["activateMfaAction"],
  "account-actions": ["changePasswordAction", "requestEmailChangeAction"],
  "mfa-reset-actions": ["resetTeamMemberMfaAction", "resetPortalUserMfaAction", "resetMfaByPlatformAction"],
  "owner-access-actions": ["changeOwnerEmailAction", "resendOwnerAccessAction"],
  "plan-actions": ["updatePlanLimitsAction"],
  // ADR-086: lo que se publica lo lee cualquiera.
  "legal-actions": ["publishLegalDocumentAction"],
  // ADR-086: borra una empresa de demostración y crea cuentas.
  "demo-actions": ["seedDemoTenantAction", "resetDemoTenantAction"],
};

/** Desde la firma hasta la siguiente declaración de primer nivel. */
function body(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`);
  if (start < 0) return "";
  const rest = source.slice(start + 1);
  const end = rest.search(/\n(?:export |async function |function |const |type )/);
  return end < 0 ? rest : rest.slice(0, end);
}

describe("acciones delicadas", () => {
  it.each(Object.entries(GATED).flatMap(([file, names]) => names.map((name) => [file, name])))(
    "%s: %s comprueba la identidad, después de autorizar",
    (file, name) => {
      const code = body(readFileSync(`src/lib/server/${file}.ts`, "utf8"), name);
      const gate = code.indexOf("requireRecentIdentity()");
      expect(gate).toBeGreaterThan(-1);
      // Primero rol y empresa: a quien no puede no se le pide que confirme nada.
      const authorization = code.search(/requireTenantRole\(|requireTenantPermission\(|requirePlatformRole\(|requireAuthenticatedUser\(|authorize\(/);
      expect(authorization).toBeGreaterThan(-1);
      expect(authorization).toBeLessThan(gate);
    },
  );

  it("la comprobación no es una server action (no se puede llamar desde el navegador)", () => {
    expect(readFileSync("src/lib/server/recent-identity.ts", "utf8")).not.toMatch(/^"use server"/m);
  });
});
