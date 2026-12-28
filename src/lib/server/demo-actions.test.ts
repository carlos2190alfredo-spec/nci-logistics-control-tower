import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  // Cualquier tabla y cualquier operación: devuelve una fila con id.
  const model = () => new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (target, operation: string) =>
      (target[operation] ??= vi.fn(async () => (operation === "findMany" ? [] : operation === "count" ? 0 : { id: "fila" }))),
  });
  const tables: Record<string, ReturnType<typeof model>> = {};
  const tx = new Proxy({} as Record<string, ReturnType<typeof model>>, { get: (_, name: string) => (tables[name] ??= model()) });
  return {
    tables,
    tx,
    existing: null as null | { id: string; isDemo: boolean },
    identity: vi.fn(async () => null as null | { status: "error"; message: string }),
    audit: vi.fn(),
    local: true,
  };
});

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/app-env", () => ({ isLocalEnv: () => mocks.local }));
vi.mock("@/lib/server/auth", () => ({ requirePlatformRole: vi.fn(async () => ({ id: "admin", platformRole: "PLATFORM_SUPER_ADMIN" })) }));
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: mocks.identity }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/crypto", () => ({ hashPassword: async () => "hash" }));
vi.mock("@/lib/server/db", () => ({
  getDb: () => ({
    tenantPlan: { findFirst: async () => ({ id: "plan-demo" }) },
    tenant: { findUnique: async () => mocks.existing },
    $transaction: async (run: (tx: unknown) => unknown) => run(mocks.tx),
  }),
}));

import { idleActionResult } from "@/lib/server/action-result";
import { resetDemoTenantAction, seedDemoTenantAction } from "@/lib/server/demo-actions";

const run = (action: typeof seedDemoTenantAction) => action(idleActionResult, new FormData());
const removed = () => mocks.tables.tenant?.delete;

beforeEach(() => {
  vi.clearAllMocks();
  for (const name of Object.keys(mocks.tables)) delete mocks.tables[name];
  mocks.existing = null;
  mocks.local = true;
  vi.stubEnv("DEMO_TENANT_PASSWORD", "x".repeat(16));
});

describe("demostración desde la plataforma", () => {
  it("fuera de local no hace nada", async () => {
    mocks.local = false;
    mocks.existing = { id: "demo", isDemo: true };
    for (const action of [seedDemoTenantAction, resetDemoTenantAction]) {
      await expect(run(action)).resolves.toMatchObject({ status: "error" });
    }
    expect(mocks.identity).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("sin identidad reciente no borra", async () => {
    mocks.existing = { id: "demo", isDemo: true };
    mocks.identity.mockResolvedValueOnce({ status: "error", message: "confirme" });
    await expect(run(resetDemoTenantAction)).resolves.toMatchObject({ message: "confirme" });
    expect(removed()).toBeUndefined();
  });

  it("no toca una empresa que no es de demostración", async () => {
    mocks.existing = { id: "real", isDemo: false };
    await expect(run(resetDemoTenantAction)).resolves.toMatchObject({ status: "error" });
    expect(removed()).toBeUndefined();
  });

  it("reiniciar borra y vuelve a crear con el mismo id, y lo anota en la misma transacción", async () => {
    mocks.existing = { id: "demo", isDemo: true };
    await expect(run(resetDemoTenantAction)).resolves.toMatchObject({ status: "success" });
    expect(removed()).toHaveBeenCalledWith({ where: { id: "demo" } });
    expect(mocks.tables.tenant!.create).toHaveBeenCalledWith({ data: expect.objectContaining({ id: "demo", isDemo: true }) });
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    const [entry, client] = mocks.audit.mock.calls[0]!;
    expect(entry).toMatchObject({ action: "demo.reset", actorId: "admin", tenantId: "demo" });
    // `toBe`, no `toEqual`: comparar el doble de la transacción recorrería todas sus «tablas».
    expect(client).toBe(mocks.tx);
  });

  it("crear no pisa una demostración existente", async () => {
    mocks.existing = { id: "demo", isDemo: true };
    await expect(run(seedDemoTenantAction)).resolves.toMatchObject({ status: "error" });
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
