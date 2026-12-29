import { beforeEach, describe, expect, it, vi } from "vitest";

/** Acciones de la plataforma sobre una empresa: identidad reciente, constancia y sin cortar el acceso. */
const mocks = vi.hoisted(() => ({
  db: { tenant: { findUnique: vi.fn(), update: vi.fn() }, $transaction: vi.fn() },
  audit: vi.fn(),
  requirePlatformRole: vi.fn(),
  requireRecentIdentity: vi.fn(),
}));
const { db, audit, requirePlatformRole, requireRecentIdentity } = mocks;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: mocks.requireRecentIdentity }));
vi.mock("@/lib/server/auth", () => ({ requirePlatformRole: mocks.requirePlatformRole }));

import { changeSubscriptionStatusAction, changeTenantPlanAction, changeTenantStatusAction } from "@/lib/server/tenant-actions";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((run: (client: typeof db) => unknown) => run(db));
  requirePlatformRole.mockResolvedValue({ id: "admin-1", platformRole: "PLATFORM_SUPER_ADMIN" });
  requireRecentIdentity.mockResolvedValue(null);
});

describe("estado de la suscripción", () => {
  const change = (subscriptionStatus: string) => changeSubscriptionStatusAction(idle, form({ tenantId: ID, subscriptionStatus }));
  beforeEach(() => db.tenant.findUnique.mockResolvedValue({ id: ID, subscriptionStatus: "TRIAL" }));

  it("cambia solo la suscripción y deja constancia", async () => {
    await expect(change("SUSPENDED")).resolves.toMatchObject({ status: "success" });
    expect(db.tenant.update).toHaveBeenCalledWith({ where: { id: ID }, data: { subscriptionStatus: "SUSPENDED" } });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "tenant.subscription_status", before: { subscriptionStatus: "TRIAL" }, after: { subscriptionStatus: "SUSPENDED" } }),
      db,
    );
  });

  it("sin identidad reciente, con un valor inventado o sin cambios no escribe", async () => {
    await expect(change("GRATIS")).resolves.toMatchObject({ status: "error" });
    await expect(change("TRIAL")).resolves.toMatchObject({ status: "success" });
    requireRecentIdentity.mockResolvedValue({ status: "error", message: "confirme que es usted" });
    await expect(change("ACTIVE")).resolves.toMatchObject({ status: "error" });
    expect(db.tenant.update).not.toHaveBeenCalled();
  });
});

describe("suspender, archivar, reactivar y cambiar el plan", () => {
  it.each([
    ["suspender", () => changeTenantStatusAction(idle, form({ tenantId: ID, action: "suspend" }))],
    ["archivar", () => changeTenantStatusAction(idle, form({ tenantId: ID, action: "archive" }))],
    ["reactivar", () => changeTenantStatusAction(idle, form({ tenantId: ID, action: "reactivate" }))],
    ["cambiar el plan", () => changeTenantPlanAction(idle, form({ tenantId: ID, planCode: "STARTER" }))],
  ])("%s pide confirmar la identidad antes de leer o escribir", async (_name, run) => {
    requireRecentIdentity.mockResolvedValue({ status: "error", message: "confirme que es usted", reauth: { mfa: true, passkey: false } });
    await expect(run()).resolves.toMatchObject({ status: "error", reauth: { mfa: true, passkey: false } });
    expect(db.tenant.findUnique).not.toHaveBeenCalled();
    expect(db.tenant.update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
