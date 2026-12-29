import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tx: {
    user: { updateMany: vi.fn() },
    session: { updateMany: vi.fn() },
    passwordResetToken: { updateMany: vi.fn() },
    driverLocationDevice: { deleteMany: vi.fn() },
  },
  audit: vi.fn(),
  verifyPassword: vi.fn(),
  rate: vi.fn(),
  identity: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/server/auth", () => ({
  requireAuthenticatedUser: async () => ({ id: "user-1", platformRole: null }),
  getCurrentSession: async () => ({ id: "session-actual" }),
}));
vi.mock("@/lib/server/db", () => ({
  getDb: () => ({
    user: { findUniqueOrThrow: async () => ({ passwordHash: "hash-actual" }) },
    $transaction: (run: (client: typeof mocks.tx) => unknown) => run(mocks.tx),
  }),
}));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/crypto", () => ({ hashPassword: async () => "hash-nuevo", verifyPassword: mocks.verifyPassword }));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: mocks.rate }));
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: mocks.identity }));
vi.mock("@/lib/server/password-reset", () => ({ RESET_MIN_PASSWORD_LENGTH: 10, RESET_MAX_PASSWORD_LENGTH: 128 }));

import { changePasswordAction } from "@/lib/server/account-actions";

// Valores de relleno: solo importan su longitud y que sean distintos entre sí.
const CURRENT = "a".repeat(12);
const NEXT = "b".repeat(16);

function change(overrides: Partial<Record<"currentPassword" | "password" | "confirmation", string>> = {}) {
  const data = new FormData();
  const values = { currentPassword: CURRENT, password: NEXT, confirmation: NEXT, ...overrides };
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return changePasswordAction({ status: "idle" }, data);
}
const nothingChanged = () => {
  expect(mocks.tx.user.updateMany).not.toHaveBeenCalled();
  expect(mocks.tx.session.updateMany).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.identity.mockResolvedValue(null);
  mocks.rate.mockResolvedValue({ allowed: true });
  mocks.verifyPassword.mockResolvedValue(true);
  mocks.tx.user.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.session.updateMany.mockResolvedValue({ count: 2 });
});

describe("changePasswordAction", () => {
  it("cambia la contraseña, cierra las demás sesiones (no la propia) y lo anota en la misma transacción", async () => {
    await expect(change()).resolves.toMatchObject({ status: "success" });
    expect(mocks.verifyPassword).toHaveBeenCalledWith("hash-actual", CURRENT);
    expect(mocks.tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: "user-1", passwordHash: "hash-actual" },
      // También anula un cambio de correo pendiente.
      data: { passwordHash: "hash-nuevo", failedLoginAttempts: 0, pendingEmail: null, pendingEmailTokenHash: null, pendingEmailExpiresAt: null },
    });
    expect(mocks.tx.session.updateMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      revokedAt: null,
      id: { not: "session-actual" },
    });
    expect(mocks.tx.passwordResetToken.updateMany).toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.password_changed", after: { closedSessions: 2 } }),
      mocks.tx,
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain(NEXT);
  });

  it("si no acierta la actual no cambia nada y queda anotado", async () => {
    mocks.verifyPassword.mockResolvedValue(false);
    const result = await change();
    expect(result).toMatchObject({ status: "error", fieldErrors: { currentPassword: expect.any(String) } });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.password_change_failed" }));
    nothingChanged();
  });

  it.each([
    [{ password: "c".repeat(9), confirmation: "c".repeat(9) }, "password"],
    [{ password: "c".repeat(129), confirmation: "c".repeat(129) }, "password"],
    [{ confirmation: "c".repeat(16) }, "confirmation"],
    [{ currentPassword: "" }, "currentPassword"],
  ])("aplica la política antes de gastar un intento (%#)", async (overrides, field) => {
    const result = await change(overrides);
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    // Nada de lo escrito vuelve al navegador.
    expect(result).not.toHaveProperty("values");
    expect(mocks.rate).not.toHaveBeenCalled();
    nothingChanged();
  });

  it("agotados los intentos no comprueba nada", async () => {
    mocks.rate.mockResolvedValue({ allowed: false });
    await expect(change()).resolves.toMatchObject({ status: "error" });
    expect(mocks.rate).toHaveBeenCalledWith(expect.objectContaining({ scope: "auth.password_change", key: "user-1" }));
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    nothingChanged();
  });

  it("sin identidad reciente no hace nada", async () => {
    mocks.identity.mockResolvedValue({ status: "error", message: "Confirme", reauth: { mfa: false, passkey: false } });
    await expect(change()).resolves.toMatchObject({ reauth: { mfa: false, passkey: false } });
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    nothingChanged();
  });

  it("si cambió entretanto, no cierra sesiones", async () => {
    mocks.tx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(change()).resolves.toMatchObject({ status: "error" });
    expect(mocks.tx.session.updateMany).not.toHaveBeenCalled();
  });
});
