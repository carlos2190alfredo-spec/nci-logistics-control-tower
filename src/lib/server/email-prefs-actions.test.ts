import { beforeEach, describe, expect, it, vi } from "vitest";

/** «Enviar correos a clientes» y «a conductores»: qué se guarda y cuándo no. */
const { tx, db, audit, hasFeature } = vi.hoisted(() => ({
  tx: { tenantSettings: { findUnique: vi.fn(), upsert: vi.fn() } },
  db: { $transaction: vi.fn() },
  audit: vi.fn(),
  hasFeature: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: async () => ({ user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "TENANT_ADMIN" } }),
}));
vi.mock("@/lib/server/plan-features", () => ({ hasPlanFeature: hasFeature, planFeatureMessage: () => "Su plan no incluye avisos." }));

import { updateEmailPrefsAction } from "@/lib/server/settings-actions";

const save = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return updateEmailPrefsAction("acme", { status: "idle" }, data);
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (run: (client: typeof tx) => unknown) => run(tx));
  hasFeature.mockResolvedValue(true);
  tx.tenantSettings.findUnique.mockResolvedValue({ notificationPrefs: { otra: "se queda", emailDrivers: true } });
});

describe("updateEmailPrefsAction", () => {
  it("guarda los dos interruptores en la empresa de la sesión, sin pisar lo demás, y lo audita dentro", async () => {
    await expect(save({ emailCustomers: "on", tenantId: "otra-empresa" })).resolves.toMatchObject({ status: "success" });
    const notificationPrefs = { otra: "se queda", emailCustomers: true, emailDrivers: false };
    expect(tx.tenantSettings.upsert).toHaveBeenCalledWith({
      where: { tenantId: "tenant-1" },
      update: { notificationPrefs },
      create: { tenantId: "tenant-1", notificationPrefs },
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "tenant-1",
        action: "tenant.email_prefs.update",
        before: { emailCustomers: false, emailDrivers: true },
        after: { emailCustomers: true, emailDrivers: false },
      }),
      tx,
    );
  });

  it("sin avisos en el plan no guarda nada", async () => {
    hasFeature.mockResolvedValue(false);
    await expect(save({ emailCustomers: "on" })).resolves.toEqual({ status: "error", message: "Su plan no incluye avisos." });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
