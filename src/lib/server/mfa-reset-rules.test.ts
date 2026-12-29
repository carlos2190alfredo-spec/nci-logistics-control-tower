import { describe, expect, it } from "vitest";
import type { TenantRole } from "@/generated/prisma";
import { evaluateCompanyMfaReset, MFA_RESET_MESSAGES, type MfaResetTarget } from "@/lib/server/mfa-reset-rules";

const actor: { userId: string; role: TenantRole } = { userId: "admin", role: "TENANT_ADMIN" };
const member = (over: Partial<MfaResetTarget> = {}): MfaResetTarget => ({
  userId: "persona",
  platformRole: null,
  teamMemberships: [{ tenantId: "acme", role: "DISPATCHER" }],
  customerMemberships: [],
  ...over,
});
const evaluate = (target: MfaResetTarget, as = actor) => evaluateCompanyMfaReset({ actor: as, tenantId: "acme", target });

describe("reiniciar la verificación en dos pasos desde una empresa", () => {
  it("permite a quien solo pertenece a la empresa, sea del equipo o de su portal", () => {
    expect(evaluate(member())).toBeNull();
    expect(evaluate(member({ teamMemberships: [], customerMemberships: [{ tenantId: "acme" }] }))).toBeNull();
  });

  it("nadie reinicia la suya por esta vía", () => {
    expect(evaluate(member({ userId: "admin" }))).toBe("SELF");
  });

  it("nunca sobre el personal de la plataforma, aunque también sea miembro", () => {
    expect(evaluate(member({ platformRole: "PLATFORM_SUPPORT" }))).toBe("PLATFORM_ACCOUNT");
    expect(evaluate(member({ platformRole: "PLATFORM_SUPER_ADMIN" }))).toBe("PLATFORM_ACCOUNT");
  });

  it("nunca sobre quien está en otra empresa, ni siquiera como usuario de un portal", () => {
    const other = member({ teamMemberships: [{ tenantId: "acme", role: "DISPATCHER" }, { tenantId: "otra", role: "DRIVER" }] });
    expect(evaluate(other)).toBe("SHARED_ACCOUNT");
    expect(evaluate(member({ customerMemberships: [{ tenantId: "otra" }] }))).toBe("SHARED_ACCOUNT");
  });

  it("un administrador no toca a un propietario; otro propietario sí", () => {
    const owner = member({ teamMemberships: [{ tenantId: "acme", role: "TENANT_OWNER" }] });
    expect(evaluate(owner)).toBe("OWNER_PROTECTED");
    expect(evaluate(owner, { userId: "dueno", role: "TENANT_OWNER" })).toBeNull();
  });
});

describe("el aviso no revela por qué se niega", () => {
  it("una sola frase para la cuenta de la plataforma y la compartida", () => {
    expect(MFA_RESET_MESSAGES.PLATFORM_ACCOUNT).toBe("Pida el reinicio al soporte de NCI.");
    expect(MFA_RESET_MESSAGES.SHARED_ACCOUNT).toBe(MFA_RESET_MESSAGES.PLATFORM_ACCOUNT);
  });

  it("sobre un propietario, el administrador recibe lo mismo esté o no en otra empresa o en la plataforma", () => {
    const owner: MfaResetTarget["teamMemberships"] = [{ tenantId: "acme", role: "TENANT_OWNER" }];
    for (const target of [
      member({ teamMemberships: owner }),
      member({ teamMemberships: [...owner, { tenantId: "otra", role: "DRIVER" }] }),
      member({ teamMemberships: owner, platformRole: "PLATFORM_SUPPORT" }),
    ]) {
      expect(evaluate(target)).toBe("OWNER_PROTECTED");
    }
    // Ser propietario de OTRA empresa no se delata: es una cuenta compartida más.
    expect(evaluate(member({ teamMemberships: [{ tenantId: "acme", role: "DISPATCHER" }, { tenantId: "otra", role: "TENANT_OWNER" }] }))).toBe("SHARED_ACCOUNT");
  });
});
