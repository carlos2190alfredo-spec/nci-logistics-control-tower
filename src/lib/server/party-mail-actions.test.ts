import { beforeEach, describe, expect, it, vi } from "vitest";

/** Asignar y cambiar en ruta avisan solo cuando el cambio se guardó, y a quien corresponde. */
const ID = vi.hoisted(() => ({
  trip: "11111111-1111-4111-8111-111111111111",
  vehicle: "22222222-2222-4222-8222-222222222222",
  driver: "33333333-3333-4333-8333-333333333333",
  other: "44444444-4444-4444-8444-444444444444",
}));
const { tx, db, mailDriver, mailCustomer, conflict } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    trip: { update: vi.fn() },
    tripAssignment: { findFirst: vi.fn(async () => null), updateMany: vi.fn(async () => ({ count: 1 })), create: vi.fn() },
    tripEvent: { create: vi.fn() },
  },
  db: {
    trip: { findFirst: vi.fn() },
    vehicle: { findFirst: vi.fn() },
    equipment: { findFirst: vi.fn() },
    driver: { findFirst: vi.fn() },
    driverWorkSchedule: { findMany: vi.fn(async () => []) },
    driverAvailabilityException: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(),
  },
  mailDriver: vi.fn(),
  mailCustomer: vi.fn(),
  conflict: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: async () => ({
    user: { id: "user-1" },
    tenant: { id: "tenant-1", slug: "acme", branding: null },
    membership: { role: "DISPATCHER" },
  }),
}));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
vi.mock("@/lib/server/party-mail", () => ({ mailDriverAboutTrip: mailDriver, mailCustomerAboutTrip: mailCustomer }));
vi.mock("@/lib/server/dispatch-gates", () => ({
  checkDispatchGates: async () => ({ ok: true, maintenanceExempt: false, unverifiedNotice: "" }),
  lockAndRecheckResources: async () => null,
}));
vi.mock("@/lib/server/resource-conflicts", () => ({ findResourceConflict: conflict }));

import { assignTripAction } from "@/lib/server/actions";
import { reassignInRouteAction } from "@/lib/server/reassign-actions";

const idle = { status: "idle" } as const;
const at = new Date("2099-03-01T13:00:00Z");
const trip = (overrides: Record<string, unknown> = {}) => ({
  id: ID.trip,
  reference: "TR-1",
  status: "CONFIRMED",
  customerAccountId: "account-1",
  vehicleId: null,
  equipmentId: null,
  driverId: null,
  scheduledAt: at,
  expectedDuration: 3600,
  serviceType: { requiresEquipment: false },
  driver: null,
  vehicle: null,
  equipment: null,
  ...overrides,
});
const locked = (overrides: Record<string, unknown> = {}) => [
  { status: "CONFIRMED", driver_id: null, vehicle_id: null, equipment_id: null, scheduled_at: at, ...overrides },
];
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const assignment = () => form({ tripId: ID.trip, vehicleId: ID.vehicle, driverId: ID.driver });

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (run: (client: typeof tx) => unknown) => run(tx));
  db.trip.findFirst.mockResolvedValue(trip());
  db.vehicle.findFirst.mockResolvedValue({ id: ID.vehicle, code: "V-1" });
  db.driver.findFirst.mockResolvedValue({ id: ID.driver, code: "C-1", name: "Uno" });
  tx.$queryRaw.mockResolvedValue(locked());
  tx.trip.update.mockResolvedValue({ id: ID.trip });
  conflict.mockResolvedValue(null);
});

describe("assignTripAction", () => {
  it("avisa al conductor asignado", async () => {
    await expect(assignTripAction("acme", idle, assignment())).resolves.toMatchObject({ status: "success" });
    expect(mailDriver.mock.calls).toEqual([[{ tenantId: "tenant-1", tripId: ID.trip, driverId: ID.driver, event: "assigned" }]]);
    expect(mailCustomer).not.toHaveBeenCalled();
  });

  it("repetir la misma asignación no vuelve a avisar", async () => {
    tx.$queryRaw.mockResolvedValue(locked({ status: "ASSIGNED", driver_id: ID.driver, vehicle_id: ID.vehicle }));
    await expect(assignTripAction("acme", idle, assignment())).resolves.toMatchObject({ status: "success" });
    expect(mailDriver).not.toHaveBeenCalled();
  });

  it("al cambiar de conductor avisa a los dos", async () => {
    tx.$queryRaw.mockResolvedValue(locked({ status: "ASSIGNED", driver_id: ID.other, vehicle_id: ID.vehicle }));
    await assignTripAction("acme", idle, assignment());
    expect(mailDriver.mock.calls.map(([mail]) => [mail.driverId, mail.event])).toEqual([
      [ID.other, "removed"],
      [ID.driver, "assigned"],
    ]);
  });

  it("si no se guardó (choque de agenda) no avisa", async () => {
    conflict.mockResolvedValue({ reference: "TR-9", resource: "C-1" });
    await expect(assignTripAction("acme", idle, assignment())).resolves.toMatchObject({ status: "error" });
    expect(mailDriver).not.toHaveBeenCalled();
    expect(mailCustomer).not.toHaveBeenCalled();
  });
});

describe("reassignInRouteAction", () => {
  const onRoad = { status: "IN_TRANSIT", vehicleId: ID.vehicle, driverId: ID.other };
  const change = () => form({ tripId: ID.trip, vehicleId: ID.vehicle, driverId: ID.driver, reason: "Se enfermó el conductor" });
  beforeEach(() => {
    db.trip.findFirst.mockResolvedValue(trip(onRoad));
    tx.$queryRaw.mockResolvedValue([{ status: "IN_TRANSIT", driver_id: ID.other, vehicle_id: ID.vehicle, equipment_id: null }]);
  });

  it("avisa a quien pierde el viaje y a quien lo recibe; al cliente no", async () => {
    await expect(reassignInRouteAction("acme", idle, change())).resolves.toMatchObject({ status: "success" });
    expect(mailDriver.mock.calls.map(([mail]) => [mail.driverId, mail.event])).toEqual([
      [ID.other, "removed"],
      [ID.driver, "assigned"],
    ]);
    expect(mailCustomer).not.toHaveBeenCalled();
  });

  it("solo cambia la unidad: ningún correo", async () => {
    db.trip.findFirst.mockResolvedValue(trip({ ...onRoad, vehicleId: ID.other, driverId: ID.driver }));
    tx.$queryRaw.mockResolvedValue([{ status: "IN_TRANSIT", driver_id: ID.driver, vehicle_id: ID.other, equipment_id: null }]);
    await expect(reassignInRouteAction("acme", idle, change())).resolves.toMatchObject({ status: "success" });
    expect(mailDriver).not.toHaveBeenCalled();
  });

  it("si el viaje cambió mientras tanto no avisa", async () => {
    tx.$queryRaw.mockResolvedValue([{ status: "DELIVERED", driver_id: ID.other, vehicle_id: ID.vehicle, equipment_id: null }]);
    await expect(reassignInRouteAction("acme", idle, change())).resolves.toMatchObject({ status: "error" });
    expect(mailDriver).not.toHaveBeenCalled();
  });
});
