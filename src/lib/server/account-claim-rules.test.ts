import { describe, expect, it } from "vitest";
import {
  canAdminCreateUserDirectly,
  planOwnerAccount,
} from "./account-claim-rules";

const account = (
  over: Partial<Parameters<typeof planOwnerAccount>[0] & object> = {},
) => ({
  emailVerified: false,
  active: true,
  isPlatformStaff: false,
  ...over,
});

describe("planOwnerAccount (SEG-01)", () => {
  it("sin cuenta se crea una nueva", () => {
    expect(planOwnerAccount(null)).toEqual({ action: "CREATE" });
  });

  it("una cuenta sin reclamar se anula antes de entregarla como propietaria", () => {
    expect(planOwnerAccount(account())).toEqual({ action: "LINK_AFTER_RESET" });
  });

  it("una cuenta reclamada conserva su contraseña", () => {
    expect(planOwnerAccount(account({ emailVerified: true }))).toEqual({
      action: "LINK_CLAIMED",
    });
  });

  it("nunca toca al personal de la plataforma, esté o no verificado", () => {
    for (const emailVerified of [true, false]) {
      expect(
        planOwnerAccount(account({ isPlatformStaff: true, emailVerified })),
      ).toEqual({
        action: "REFUSE",
        reason: "PLATFORM_STAFF",
      });
    }
  });

  it("rechaza una cuenta desactivada", () => {
    expect(
      planOwnerAccount(account({ active: false, emailVerified: true })),
    ).toEqual({ action: "REFUSE", reason: "INACTIVE" });
  });
});

describe("canAdminCreateUserDirectly (D6)", () => {
  it("solo para correos sin cuenta", () => {
    expect(canAdminCreateUserDirectly({ exists: false })).toBe(true);
    expect(canAdminCreateUserDirectly({ exists: true })).toBe(false);
  });
});
