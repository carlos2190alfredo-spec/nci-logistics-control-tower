import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";
const TRIP = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    trip: { findFirst: vi.fn() },
    tripStop: { deleteMany: vi.fn(), createMany: vi.fn() },
    tripRouteEstimate: { updateMany: vi.fn() },
  };
  return {
    tx,
    db: { $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)), trip: { findFirst: vi.fn() }, tripRouteEstimate: { findFirst: vi.fn(), create: vi.fn() } },
    tenant: { isDemo: false },
    audit: vi.fn(),
    estimate: vi.fn(),
    providerName: "SIMULATED",
  };
});

vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: vi.fn(async () => ({
    user: { id: "u1" },
    tenant: { id: TENANT, isDemo: mocks.tenant.isDemo },
    membership: { role: "DISPATCHER" },
  })),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/routes", () => ({
  createRouteProvider: () => ({ name: mocks.providerName, requestHash: () => "h", estimate: mocks.estimate }),
}));

import { idleActionResult } from "@/lib/server/action-result";
import { calculateRouteEstimateAction, saveTripStopsAction } from "@/lib/server/route-actions";

function save(stops: unknown) {
  const data = new FormData();
  data.set("tenantSlug", "acme");
  data.set("tripId", TRIP);
  if (stops !== undefined) data.set("stops", typeof stops === "string" ? stops : JSON.stringify(stops));
  return saveTripStopsAction(idleActionResult, data);
}

const existing = {
  id: "s1",
  addressText: "Muelle 1",
  latitude: 9.3,
  longitude: -79.9,
  placeId: null,
  plannedArrivalAt: null,
  plannedDepartureAt: null,
  timeWindowStart: new Date("2026-12-30T13:00:00Z"),
  timeWindowEnd: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tenant.isDemo = false;
  mocks.providerName = "SIMULATED";
  mocks.tx.trip.findFirst.mockResolvedValue({ status: "CONFIRMED", stops: [existing] });
});

describe("saveTripStopsAction", () => {
  it("busca el viaje en la empresa de la sesión y numera las paradas en el orden recibido", async () => {
    const result = await save([
      { type: "PICKUP", addressText: " Muelle 1 ", id: "s1", contactName: "Ana" },
      { type: "DELIVERY", addressText: "Bodega 2" },
    ]);
    expect(result.status).toBe("success");
    expect(mocks.tx.trip.findFirst.mock.calls[0]![0].where).toEqual({ id: TRIP, tenantId: TENANT });
    const data = mocks.tx.tripStop.createMany.mock.calls[0]![0].data;
    expect(data[0]).toMatchObject({ id: "s1", tenantId: TENANT, sequence: 1, latitude: 9.3, contactName: "Ana", timeWindowStart: existing.timeWindowStart });
    expect(data[1]).toMatchObject({ sequence: 2, latitude: null, contactName: null });
    expect(data[1]).not.toHaveProperty("id");
    // La ruta con coordenadas no cambió: la estimación sigue valiendo.
    expect(mocks.tx.tripRouteEstimate.updateMany).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "trip.stops.saved" }), mocks.tx);
  });

  it("al cambiar la dirección suelta las coordenadas y marca vieja la estimación", async () => {
    await save([{ type: "PICKUP", addressText: "Otro muelle", id: "s1" }]);
    expect(mocks.tx.tripStop.createMany.mock.calls[0]![0].data[0]).toMatchObject({ latitude: null, longitude: null });
    expect(mocks.tx.tripRouteEstimate.updateMany).toHaveBeenCalledWith({ where: { tenantId: TENANT, tripId: TRIP }, data: { status: "STALE" } });
  });

  it("interpreta la ubicación pegada; vacía la quita", async () => {
    await save([{ type: "PICKUP", addressText: "Muelle 1", id: "s1", location: "https://www.google.com/maps/@8.95,-79.57,15z" }]);
    expect(mocks.tx.tripStop.createMany.mock.calls[0]![0].data[0]).toMatchObject({ latitude: 8.95, longitude: -79.57 });
    expect(mocks.tx.tripRouteEstimate.updateMany).toHaveBeenCalled();
    await save([{ type: "PICKUP", addressText: "Muelle 1", id: "s1", location: "" }]);
    expect(mocks.tx.tripStop.createMany.mock.calls[1]![0].data[0]).toMatchObject({ latitude: null, longitude: null });
  });

  it("las coordenadas que no se tocaron no pasan a una dirección nueva", async () => {
    await save([{ type: "PICKUP", addressText: "Otro muelle", id: "s1", location: "9.3, -79.9" }]);
    expect(mocks.tx.tripStop.createMany.mock.calls[0]![0].data[0]).toMatchObject({ latitude: null, longitude: null });
  });

  it("un enlace corto se rechaza con su explicación y no guarda nada", async () => {
    const result = await save([{ type: "PICKUP", addressText: "Muelle 1", location: "https://maps.app.goo.gl/x" }]);
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("Parada 1: los enlaces cortos") });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("una lista vacía quita las paradas; una que no llega o no se lee no toca nada", async () => {
    expect((await save([])).status).toBe("success");
    expect(mocks.tx.tripStop.createMany).not.toHaveBeenCalled();
    vi.clearAllMocks();
    for (const bad of [undefined, "{", "{}", [{ type: "OTRA", addressText: "x" }], [{ type: "PICKUP", addressText: "  " }]]) {
      expect((await save(bad)).status).toBe("error");
    }
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it.each(["IN_TRANSIT", "DELIVERED_PENDING_EVIDENCE", "CLOSED", "CANCELLED"])("no cambia paradas de un viaje %s", async (status) => {
    mocks.tx.trip.findFirst.mockResolvedValue({ status, stops: [] });
    expect((await save([{ type: "PICKUP", addressText: "Muelle" }])).status).toBe("error");
    expect(mocks.tx.tripStop.deleteMany).not.toHaveBeenCalled();
  });

  it("un viaje de otra empresa no se toca", async () => {
    mocks.tx.trip.findFirst.mockResolvedValue(null);
    expect((await save([])).status).toBe("error");
    expect(mocks.tx.tripStop.deleteMany).not.toHaveBeenCalled();
  });
});

describe("calculateRouteEstimateAction (ADR-058)", () => {
  const stops = [
    { id: "a", sequence: 1, type: "PICKUP", latitude: 9.3, longitude: -79.9, label: null, addressText: "A" },
    { id: "b", sequence: 2, type: "DELIVERY", latitude: 8.9, longitude: -79.5, label: null, addressText: "B" },
  ];
  const calculate = () => {
    const data = new FormData();
    data.set("tenantSlug", "acme");
    data.set("tripId", TRIP);
    return calculateRouteEstimateAction(idleActionResult, data);
  };

  it("a una empresa real no le calcula ni guarda una estimación simulada", async () => {
    mocks.db.trip.findFirst.mockResolvedValue({ id: TRIP, scheduledAt: new Date(), stops });
    expect((await calculate()).status).toBe("error");
    expect(mocks.estimate).not.toHaveBeenCalled();
    expect(mocks.db.tripRouteEstimate.create).not.toHaveBeenCalled();
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });
});
