import { beforeEach, describe, expect, it, vi } from "vitest";

// Ediciones de administración y módulos: qué se guarda, qué se rechaza y que la empresa sale siempre del servidor.
const mocks = vi.hoisted(() => ({
  db: {
    tenantBranding: { findUnique: vi.fn(), upsert: vi.fn() },
    $transaction: vi.fn(),
  },
  audit: vi.fn(),
}));
const { db, audit } = mocks;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/modules", () => ({ requireModuleEnabled: vi.fn() }));
vi.mock("@/lib/server/auth", () => {
  const session = async () => ({ user: { id: "user-1" }, tenant: { id: "tenant-1", name: "Acme" }, membership: { role: "TENANT_OWNER" } });
  return { requireTenantRole: vi.fn(session), requireTenantPermission: vi.fn(session) };
});

import { updateBrandingAction } from "@/lib/server/settings-actions";

const idle = { status: "idle" } as const;
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((run: (client: typeof db) => unknown) => run(db));
});

describe("marca de la empresa", () => {
  const brand = { wordmark: " Acme Cargo ", primary: "#0F2D46", secondary: "#2563eb", accent: "#f97316", footerText: "Acme, Colón" };

  it("guarda en la empresa de la sesión y lo anota", async () => {
    await expect(updateBrandingAction("acme", idle, form({ ...brand, tenantId: "otra" }))).resolves.toMatchObject({ status: "success" });
    const saved = { wordmark: "Acme Cargo", primary: "#0f2d46", secondary: "#2563eb", accent: "#f97316", footerText: "Acme, Colón" };
    expect(db.tenantBranding.upsert).toHaveBeenCalledWith({
      where: { tenantId: "tenant-1" },
      update: saved,
      create: { tenantId: "tenant-1", ...saved },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "tenant.branding.update", tenantId: "tenant-1" }), db);
  });

  it.each([
    [{ primary: "rojo" }, "primary"],
    [{ accent: "#fff" }, "accent"],
    [{ secondary: "url(javascript:alert(1))" }, "secondary"],
    [{ wordmark: "" }, "wordmark"],
    [{ footerText: "x".repeat(201) }, "footerText"],
  ])("rechaza sin guardar (%#)", async (override, field) => {
    const result = await updateBrandingAction("acme", idle, form({ ...brand, ...override }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.tenantBranding.upsert).not.toHaveBeenCalled();
  });
});
