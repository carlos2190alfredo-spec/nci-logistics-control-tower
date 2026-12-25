import { beforeEach, describe, expect, it, vi } from "vitest";

const db = {
  trip: { findFirst: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn((run: (client: unknown) => unknown): unknown => run(db)),
};
const auth = { requireTenantRole: vi.fn() };

vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/auth", () => ({ requireTenantRole: (...a: unknown[]) => auth.requireTenantRole(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/audit", () => ({ audit: vi.fn() }));

import { audit } from "@/lib/server/audit";
import { setTripEtaAction } from "./trip-eta-actions";

const IDLE = { status: "idle" } as const;
const NOW = new Date("2026-12-06T15:00:00.000Z"); // 10:00 en Panamá
const SCHEDULED = new Date("2026-12-07T13:00:00.000Z"); // 7 dic, 08:00 en Panamá

/** Los ids reales son UUID: uno con otra forma ya no llega a la consulta (ADR-069). */
const TRIP_ID = "7a000000-0000-4000-8000-000000000001";

function form(eta: string, tripId = TRIP_ID) {
  const data = new FormData();
  data.set("tripId", tripId);
  data.set("eta", eta);
  return data;
}

function sampleTrip(overrides: Record<string, unknown> = {}) {
  return { id: TRIP_ID, reference: "ACME-TR-0001", status: "CONFIRMED", scheduledAt: SCHEDULED, eta: null, ...overrides };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  auth.requireTenantRole.mockResolvedValue({
    user: { id: "user-1" },
    tenant: { id: "tenant-1", slug: "acme" },
    membership: { role: "DISPATCHER" },
  });
  db.trip.findFirst.mockResolvedValue(sampleTrip());
  db.trip.updateMany.mockResolvedValue({ count: 1 });
});

describe("setTripEtaAction (ADR-058)", () => {
  it("guarda la hora de pared de Panamá, acotada al tenant de la sesión, y audita", async () => {
    const result = await setTripEtaAction("acme", IDLE, form("2026-12-07T14:30"));

    expect(result).toEqual({ status: "success", message: "ACME-TR-0001: hora de llegada guardada." });
    expect(auth.requireTenantRole).toHaveBeenCalledWith("acme", ["DISPATCHER", "TENANT_OWNER", "OPERATIONS_MANAGER"]);
    expect(db.trip.findFirst.mock.calls[0][0].where).toEqual({ id: TRIP_ID, tenantId: "tenant-1" });
    expect(db.trip.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: TRIP_ID, tenantId: "tenant-1" },
      data: { eta: new Date("2026-12-07T19:30:00.000Z") },
    });
    expect(vi.mocked(audit).mock.calls[0][0]).toMatchObject({ action: "trip.eta.update", entityId: TRIP_ID });
  });

  it("un campo vacío quita la hora", async () => {
    db.trip.findFirst.mockResolvedValue(sampleTrip({ eta: new Date("2026-12-07T19:30:00.000Z") }));
    const result = await setTripEtaAction("acme", IDLE, form(""));
    expect(result).toEqual({ status: "success", message: "ACME-TR-0001: hora de llegada retirada." });
    expect(db.trip.updateMany.mock.calls[0][0].data).toEqual({ eta: null });
  });

  it.each([
    ["mañana", /no es válida/],
    ["2026-12-06T09:00", /ya pasó/],
    ["2026-12-07T07:00", /anterior a la hora programada/],
  ])("rechaza %s sin escribir", async (value, message) => {
    const result = await setTripEtaAction("acme", IDLE, form(value));
    expect(result).toMatchObject({ status: "error", message: expect.stringMatching(message) });
    expect(db.trip.updateMany).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("no toca un viaje de otra empresa", async () => {
    db.trip.findFirst.mockResolvedValue(null);
    const result = await setTripEtaAction("acme", IDLE, form("2026-12-07T14:30", "trip-ajeno"));
    expect(result).toMatchObject({ status: "error", message: expect.stringMatching(/no pertenece/) });
    expect(db.trip.updateMany).not.toHaveBeenCalled();
  });

  it.each(["ARRIVED_AT_DESTINATION", "DELIVERED", "CLOSED", "CANCELLED"])("no admite hora en %s", async (status) => {
    db.trip.findFirst.mockResolvedValue(sampleTrip({ status }));
    const result = await setTripEtaAction("acme", IDLE, form("2026-12-07T14:30"));
    expect(result).toMatchObject({ status: "error", message: expect.stringMatching(/ya no admite/) });
    expect(db.trip.updateMany).not.toHaveBeenCalled();
  });

  it("si el viaje cambió de estado entre la lectura y la escritura, no audita", async () => {
    db.trip.updateMany.mockResolvedValue({ count: 0 });
    const result = await setTripEtaAction("acme", IDLE, form("2026-12-07T14:30"));
    expect(result).toMatchObject({ status: "error", message: expect.stringMatching(/cambió de estado/) });
    expect(audit).not.toHaveBeenCalled();
  });
});
