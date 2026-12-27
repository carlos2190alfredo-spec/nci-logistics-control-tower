import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, audit, requireTenantPermission } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    driver: { findFirst: vi.fn(), update: vi.fn() },
    serviceType: { findMany: vi.fn() },
  },
  audit: vi.fn(),
  requireTenantPermission: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ $transaction: (run: (client: typeof tx) => unknown) => run(tx) }) }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission }));

import { updateDriverAuthorizationsAction } from "@/lib/server/driver-authorization-actions";

const ID = "11111111-1111-4111-8111-111111111111";
const run = (...codes: string[]) => {
  const data = new FormData();
  for (const code of codes) data.append("serviceCode", code);
  return updateDriverAuthorizationsAction("acme", ID, { status: "idle" }, data);
};

beforeEach(() => {
  vi.clearAllMocks();
  requireTenantPermission.mockResolvedValue({ user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "OPERATIONS_MANAGER" } });
  tx.$queryRaw.mockResolvedValue([{ id: ID }]);
  tx.driver.findFirst.mockResolvedValue({ authorizations: ["FUEL"] });
  tx.serviceType.findMany.mockImplementation(({ where }) =>
    Promise.resolve(["CONTAINER", "FUEL"].filter((code) => where.code.in.includes(code)).map((code) => ({ code }))),
  );
});

describe("updateDriverAuthorizationsAction", () => {
  it("guarda los códigos marcados, sin repetir, y audita el antes y el después", async () => {
    await expect(run("FUEL", "CONTAINER", "FUEL")).resolves.toMatchObject({ status: "success" });
    expect(requireTenantPermission).toHaveBeenCalledWith("acme", "tenant.drivers.manage");
    expect(tx.driver.update).toHaveBeenCalledWith({ where: { id: ID }, data: { authorizations: ["CONTAINER", "FUEL"] } });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ before: { authorizations: ["FUEL"] }, after: { authorizations: ["CONTAINER", "FUEL"] } }),
      tx,
    );
    expect(tx.serviceType.findMany.mock.calls[0][0].where.tenantId).toBe("tenant-1");
  });

  it("sin marcar nada queda para cualquier servicio", async () => {
    await expect(run()).resolves.toMatchObject({ status: "success" });
    expect(tx.driver.update).toHaveBeenCalledWith({ where: { id: ID }, data: { authorizations: [] } });
  });

  it("un código que no es de la empresa no se guarda", async () => {
    await expect(run("FUEL", "AJENO")).resolves.toMatchObject({ status: "error" });
    expect(tx.driver.update).not.toHaveBeenCalled();
  });

  it("un conductor de otra empresa no existe", async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(run("FUEL")).resolves.toMatchObject({ status: "error" });
    expect(tx.driver.update).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
