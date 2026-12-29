import { beforeEach, describe, expect, it, vi } from "vitest";

// Una orden de carga peligrosa enlazada a un viaje y sin aprobar impide asignarlo.
const db = vi.hoisted(() => ({
  complianceException: { findMany: vi.fn(async () => []) },
  complianceDocument: { findMany: vi.fn(async () => []) },
  complianceRule: { findMany: vi.fn(async () => []) },
  hazmatShipment: { findMany: vi.fn() },
}));

vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/maintenance-data", () => ({ findBlockingOrderCodes: vi.fn(async () => []) }));

import { checkDispatchGates } from "@/lib/server/dispatch-gates";

const gates = () =>
  checkDispatchGates({
    tenantId: "tenant-1",
    tripId: "trip-1",
    serviceType: { code: "GENERAL", name: "General" },
    vehicle: { code: "VH-1", plate: "AB1", status: "AVAILABLE" } as never,
    equipment: null,
    driver: { code: "DR-1", status: "AVAILABLE", authorizations: [] } as never,
    now: new Date(),
  });

beforeEach(() => vi.clearAllMocks());

describe("carga peligrosa enlazada a un viaje", () => {
  it("sin aprobar, el viaje no se asigna", async () => {
    db.hazmatShipment.findMany.mockResolvedValue([{ reference: "HZ-7" }]);
    await expect(gates()).resolves.toMatchObject({ ok: false, message: expect.stringContaining("HZ-7") });
    expect(db.hazmatShipment.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "tenant-1", tripId: "trip-1", approvedAt: null });
  });

  it("aprobada con otra unidad, no se asigna", async () => {
    db.hazmatShipment.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ reference: "HZ-8", driverCode: "DR-1", vehicleCode: "VH-9", tankCode: null }]);
    await expect(gates()).resolves.toMatchObject({ ok: false, message: expect.stringContaining("HZ-8: cabezal VH-9 (asignado: VH-1)") });
  });

  it("sin órdenes pendientes no estorba", async () => {
    db.hazmatShipment.findMany.mockResolvedValue([]);
    await expect(gates()).resolves.toMatchObject({ ok: true });
  });
});
