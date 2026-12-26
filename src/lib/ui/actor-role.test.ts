import { describe, expect, it } from "vitest";
import { actorRoleLabel } from "@/lib/ui/status";

describe("actorRoleLabel (auditoría y seguridad de la empresa)", () => {
  it("traduce los roles que se guardan en la auditoría", () => {
    expect(actorRoleLabel("TENANT_OWNER")).toBe("Propietario");
    expect(actorRoleLabel("DRIVER")).toBe("Conductor");
    expect(actorRoleLabel("CUSTOMER_ADMIN")).toBe("Administrador de cuenta");
    expect(actorRoleLabel("CUSTOMER")).toBe("Cliente");
    expect(actorRoleLabel("PLATFORM_SUPER_ADMIN")).toBe("Plataforma");
    expect(actorRoleLabel("SYSTEM")).toBe("Sistema");
    expect(actorRoleLabel("USER")).toBe("Usuario");
  });

  it("sin rol muestra una raya y un valor desconocido no desaparece", () => {
    expect(actorRoleLabel(null)).toBe("—");
    expect(actorRoleLabel("OTRO")).toBe("OTRO");
  });
});
