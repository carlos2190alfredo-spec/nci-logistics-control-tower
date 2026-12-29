import { beforeEach, describe, expect, it, vi } from "vitest";

// COD-12 (ADR-065): reprogramar cambia solo la fecha, vuelve a revisar choques y deja motivo y evento.
const { tx, audit, notify, mailCustomer, mailDriver, requireTenantPermission } = vi.hoisted(() => ({
  mailCustomer: vi.fn(),
  mailDriver: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    trip: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    tripAssignment: { updateMany: vi.fn() },
    tripEvent: { create: vi.fn() },
    driverWorkSchedule: { findMany: vi.fn(async () => []) },
    driverAvailabilityException: { findMany: vi.fn(async (): Promise<unknown[]> => []) },
  },
  audit: vi.fn(),
  notify: vi.fn(),
  requireTenantPermission: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ $transaction: (run: (client: typeof tx) => unknown) => run(tx) }) }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: notify }));
vi.mock("@/lib/server/party-mail", () => ({ mailCustomerAboutTrip: mailCustomer, mailDriverAboutTrip: mailDriver }));

import { rescheduleTripAction } from "@/lib/server/reschedule-actions";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
const current = new Date("2099-03-01T13:00:00Z");
const trip = {
  id: ID,
  reference: "TRP-7",
  status: "ASSIGNED",
  scheduledAt: current,
  expectedDuration: 3600,
  customerAccountId: "account-1",
  vehicle: { id: "v-1", code: "V-1" },
  equipment: null,
  driver: { id: "d-1", code: "C-1" },
};
function run(fields: Record<string, string> = {}) {
  const data = new FormData();
  const values = { tripId: ID, scheduledAt: "2099-03-05T09:30", reason: "El cliente no tiene la carga lista", ...fields };
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return rescheduleTripAction("acme", idle, data);
}
const nothingWritten = () => {
  expect(tx.trip.update).not.toHaveBeenCalled();
  expect(tx.tripEvent.create).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
  expect(mailCustomer).not.toHaveBeenCalled();
  expect(mailDriver).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  requireTenantPermission.mockResolvedValue({ user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "DISPATCHER" } });
  tx.$queryRaw.mockResolvedValue([{ id: ID }]);
  tx.trip.findFirst.mockResolvedValue(trip);
  tx.trip.findMany.mockResolvedValue([]);
});

describe("rescheduleTripAction", () => {
  it("solo despachador, gerente de operaciones, propietario y administrador", async () => {
    await run();
    expect(requireTenantPermission).toHaveBeenCalledWith("acme", "tenant.trips.reschedule");
  });

  it("cambia la fecha (hora de Panamá), borra la llegada estimada y conserva el estado", async () => {
    await expect(run()).resolves.toMatchObject({ status: "success" });
    const scheduledAt = new Date("2099-03-05T14:30:00Z");
    expect(tx.trip.update).toHaveBeenCalledWith({ where: { id: ID }, data: { scheduledAt, eta: null } });
    expect(tx.tripAssignment.updateMany).toHaveBeenCalledWith({
      where: { tenantId: "tenant-1", tripId: ID, active: true },
      data: { scheduledAt },
    });
    const event = tx.tripEvent.create.mock.calls[0][0].data;
    expect(event).toMatchObject({
      fromStatus: "ASSIGNED",
      toStatus: "ASSIGNED",
      reason: "El cliente no tiene la carga lista",
      visibleToCustomer: true,
    });
    expect(event.note).toMatch(/^Servicio reprogramado para el .*2099/);
    expect(event.note).not.toContain("..");
    // El cliente recibe la fecha nueva, nunca el motivo.
    expect(event.note).not.toContain("carga lista");
    expect(JSON.stringify(notify.mock.calls)).not.toContain("carga lista");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "trip.reschedule", entityId: ID }), tx);
    const mail = { tenantId: "tenant-1", tripId: ID, event: "rescheduled" };
    expect(mailCustomer).toHaveBeenCalledWith(mail);
    expect(mailDriver).toHaveBeenCalledWith(mail);
  });

  it("vuelve a revisar choques: con otro viaje del mismo conductor no guarda nada", async () => {
    tx.trip.findMany.mockResolvedValue([
      {
        reference: "TRP-9",
        vehicleId: null,
        equipmentId: null,
        driverId: "d-1",
        scheduledAt: new Date("2099-03-05T15:00:00Z"),
        expectedDuration: 3600,
        status: "ASSIGNED",
      },
    ]);
    const result = await run();
    expect(result).toMatchObject({ status: "error", fieldErrors: { scheduledAt: expect.stringContaining("TRP-9") } });
    expect(tx.trip.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "tenant-1", id: { not: ID } });
    nothingWritten();
  });

  it("sin recursos asignados no hay con qué chocar", async () => {
    tx.trip.findFirst.mockResolvedValue({ ...trip, status: "CONFIRMED", vehicle: null, driver: null });
    await expect(run()).resolves.toMatchObject({ status: "success" });
    expect(tx.trip.findMany).not.toHaveBeenCalled();
  });

  it.each(["DELIVERY_FAILED", "CONFIRMED", "DRIVER_CONFIRMED"])("se puede en %s", async (status) => {
    tx.trip.findFirst.mockResolvedValue({ ...trip, status });
    await expect(run()).resolves.toMatchObject({ status: "success" });
  });

  it.each(["EN_ROUTE_TO_ORIGIN", "IN_TRANSIT", "DELIVERED", "CLOSED", "CANCELLED"])("no se puede en %s", async (status) => {
    tx.trip.findFirst.mockResolvedValue({ ...trip, status });
    await expect(run()).resolves.toMatchObject({ status: "error" });
    nothingWritten();
  });

  it.each([
    ["sin motivo", { reason: "" }, "reason"],
    ["motivo muy corto", { reason: "no" }, "reason"],
    ["fecha pasada", { scheduledAt: "2020-01-01T10:00" }, "scheduledAt"],
    ["fecha imposible", { scheduledAt: "2099-02-31T10:00" }, "scheduledAt"],
    ["la misma fecha", { scheduledAt: "2099-03-01T08:00" }, "scheduledAt"],
  ])("%s: lo dice junto al campo y no guarda", async (_case, fields, field) => {
    await expect(run(fields)).resolves.toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    nothingWritten();
  });

  it("de otra empresa: no existe", async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(run()).resolves.toMatchObject({ status: "error" });
    nothingWritten();
  });
});
