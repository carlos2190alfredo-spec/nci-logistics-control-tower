import { beforeEach, describe, expect, it, vi } from "vitest";

// Corregir un viaje: solo antes de salir; cliente y servicio solo sin cobro ni evidencia.
const { tx, audit, requireTenantPermission } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    trip: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    customerAccount: { findFirst: vi.fn() },
    serviceType: { findFirst: vi.fn() },
    serviceRequest: { updateMany: vi.fn() },
    driver: { findFirst: vi.fn() },
    container: { count: vi.fn(), updateMany: vi.fn() },
    hazmatShipment: { count: vi.fn() },
    trackingLink: { count: vi.fn() },
    tripEvent: { create: vi.fn() },
    tripRouteEstimate: { updateMany: vi.fn() },
  },
  audit: vi.fn(),
  requireTenantPermission: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ $transaction: (run: (client: typeof tx) => unknown) => run(tx) }) }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission }));

import { correctTripAction } from "@/lib/server/trip-correction-actions";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const OTHER_CUSTOMER = "33333333-3333-4333-8333-333333333333";
const SERVICE = "44444444-4444-4444-8444-444444444444";
const OTHER_SERVICE = "55555555-5555-4555-8555-555555555555";

const trip = {
  id: ID,
  reference: "TRP-7",
  status: "ASSIGNED",
  origin: "Colón",
  destination: "David",
  customerAccountId: CUSTOMER,
  serviceTypeId: SERVICE,
  vehicleId: "v-1",
  equipmentId: null,
  driverId: "d-1",
  vehicle: { id: "v-1", code: "V-1" },
  equipment: null,
  driver: { id: "d-1", code: "C-1" },
  scheduledAt: new Date("2099-03-01T08:00:00Z"),
  expectedDuration: 3600,
  eta: new Date("2099-03-01T13:00:00Z"),
  routePoints: [],
  customerAccount: { name: "Cliente uno" },
  serviceType: { name: "Carga seca" },
  serviceRequest: { id: "req-1", source: "PHONE" },
  billingMark: null,
  proof: null,
  _count: { financialEntries: 0, documents: 0, fileAttachments: 0, incidents: 0 },
};

function run(fields: Record<string, string> = {}) {
  const data = new FormData();
  const values = { tripId: ID, origin: "Colón", destination: "David", customerAccountId: CUSTOMER, serviceTypeId: SERVICE, ...fields };
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return correctTripAction("acme", idle, data);
}
const nothingWritten = () => {
  expect(tx.trip.update).not.toHaveBeenCalled();
  expect(tx.serviceRequest.updateMany).not.toHaveBeenCalled();
  expect(tx.tripEvent.create).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  requireTenantPermission.mockResolvedValue({
    user: { id: "user-1" },
    tenant: { id: "tenant-1", isDemo: false },
    membership: { role: "DISPATCHER" },
  });
  tx.$queryRaw.mockResolvedValue([{ id: ID }]);
  tx.trip.findFirst.mockResolvedValue(trip);
  tx.trip.findMany.mockResolvedValue([]);
  tx.customerAccount.findFirst.mockResolvedValue({ name: "Cliente dos" });
  tx.serviceType.findFirst.mockResolvedValue({ name: "Contenedor", code: "CONT", requiresEquipment: false });
  tx.driver.findFirst.mockResolvedValue({ code: "C-1", authorizations: [] });
  tx.container.count.mockResolvedValue(0);
  tx.hazmatShipment.count.mockResolvedValue(0);
  tx.trackingLink.count.mockResolvedValue(0);
});

describe("correctTripAction", () => {
  it("exige el permiso de crear viajes", async () => {
    await run({ destination: "Santiago" });
    expect(requireTenantPermission).toHaveBeenCalledWith("acme", "tenant.trips.create");
  });

  it("corrige la ruta, borra la llegada estimada, corrige la solicitud de operaciones y lo deja anotado", async () => {
    await expect(run({ destination: "Santiago" })).resolves.toMatchObject({ status: "success" });
    const next = { origin: "Colón", destination: "Santiago", customerAccountId: CUSTOMER, serviceTypeId: SERVICE };
    expect(tx.trip.update).toHaveBeenCalledWith({ where: { id: ID }, data: { ...next, eta: null } });
    expect(tx.serviceRequest.updateMany).toHaveBeenCalledWith({ where: { id: "req-1", tenantId: "tenant-1" }, data: next });
    expect(tx.tripEvent.create.mock.calls[0][0].data).toMatchObject({
      fromStatus: "ASSIGNED",
      toStatus: "ASSIGNED",
      note: "Datos del viaje corregidos: destino.",
      visibleToCustomer: false,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "trip.correct", before: { destination: "David" }, after: { destination: "Santiago" } }),
      tx,
    );
  });

  it("la solicitud que escribió el cliente en el portal no se reescribe", async () => {
    tx.trip.findFirst.mockResolvedValue({ ...trip, serviceRequest: { id: "req-1", source: "PORTAL" } });
    await expect(run({ destination: "Santiago" })).resolves.toMatchObject({ status: "success" });
    expect(tx.serviceRequest.updateMany).not.toHaveBeenCalled();
  });

  it("un viaje del portal no cambia de cliente", async () => {
    tx.trip.findFirst.mockResolvedValue({ ...trip, serviceRequest: { id: "req-1", source: "PORTAL" } });
    await expect(run({ customerAccountId: OTHER_CUSTOMER })).resolves.toMatchObject({ status: "error" });
    nothingWritten();
  });

  it.each(["EN_ROUTE_TO_ORIGIN", "IN_TRANSIT", "DELIVERY_FAILED", "DELIVERED", "CLOSED", "CANCELLED"])(
    "no se puede en %s",
    async (status) => {
      tx.trip.findFirst.mockResolvedValue({ ...trip, status });
      await expect(run({ destination: "Santiago" })).resolves.toMatchObject({ status: "error" });
      nothingWritten();
    },
  );

  it.each([
    ["marca de cobro", { billingMark: { id: "m" } }],
    ["movimientos", { _count: { ...trip._count, financialEntries: 1 } }],
    ["prueba de entrega", { proof: { id: "p" } }],
    ["documentos", { _count: { ...trip._count, documents: 1 } }],
    ["archivos", { _count: { ...trip._count, fileAttachments: 1 } }],
  ])("con %s no cambia cliente ni servicio, pero sí la ruta", async (_case, extra) => {
    tx.trip.findFirst.mockResolvedValue({ ...trip, ...extra });
    await expect(run({ customerAccountId: OTHER_CUSTOMER })).resolves.toMatchObject({ status: "error" });
    await expect(run({ serviceTypeId: OTHER_SERVICE })).resolves.toMatchObject({ status: "error" });
    nothingWritten();
    await expect(run({ destination: "Santiago" })).resolves.toMatchObject({ status: "success" });
  });

  it.each(["container", "hazmatShipment", "trackingLink"] as const)("con %s del viaje no cambia de cliente", async (model) => {
    tx[model].count.mockResolvedValue(1);
    await expect(run({ customerAccountId: OTHER_CUSTOMER })).resolves.toMatchObject({ status: "error" });
    nothingWritten();
  });

  it("cliente o servicio de otra empresa o inactivo: no se guarda", async () => {
    tx.customerAccount.findFirst.mockResolvedValue(null);
    tx.serviceType.findFirst.mockResolvedValue(null);
    await expect(run({ customerAccountId: OTHER_CUSTOMER })).resolves.toMatchObject({ status: "error" });
    await expect(run({ serviceTypeId: OTHER_SERVICE })).resolves.toMatchObject({ status: "error" });
    expect(tx.customerAccount.findFirst.mock.calls[0][0].where).toMatchObject({ tenantId: "tenant-1", active: true });
    expect(tx.serviceType.findFirst.mock.calls[0][0].where).toMatchObject({ tenantId: "tenant-1", active: true });
    nothingWritten();
  });

  it("el servicio nuevo respeta las guardas de asignación: equipo y autorización del conductor", async () => {
    tx.serviceType.findFirst.mockResolvedValue({ name: "Contenedor", code: "CONT", requiresEquipment: true });
    await expect(run({ serviceTypeId: OTHER_SERVICE })).resolves.toMatchObject({
      status: "error",
      fieldErrors: { serviceTypeId: expect.stringContaining("equipo") },
    });
    tx.serviceType.findFirst.mockResolvedValue({ name: "Contenedor", code: "CONT", requiresEquipment: false });
    tx.driver.findFirst.mockResolvedValue({ code: "C-1", authorizations: ["SECA"] });
    await expect(run({ serviceTypeId: OTHER_SERVICE })).resolves.toMatchObject({
      status: "error",
      fieldErrors: { serviceTypeId: expect.stringContaining("C-1") },
    });
    nothingWritten();
  });

  it("guarda la duración en segundos sin tocar la llegada estimada", async () => {
    await expect(run({ durationHours: "2,5" })).resolves.toMatchObject({ status: "success" });
    expect(tx.trip.update.mock.calls[0][0].data).toMatchObject({ expectedDuration: 9000 });
    expect(tx.trip.update.mock.calls[0][0].data).not.toHaveProperty("eta");
  });

  it("alargar la duración revisa choques de agenda", async () => {
    tx.trip.findMany.mockResolvedValue([
      {
        reference: "TRP-9",
        vehicleId: null,
        equipmentId: null,
        driverId: "d-1",
        scheduledAt: new Date("2099-03-01T20:00:00Z"),
        expectedDuration: 3600,
        status: "ASSIGNED",
      },
    ]);
    await expect(run({ durationHours: "24" })).resolves.toMatchObject({
      status: "error",
      fieldErrors: { durationHours: expect.stringContaining("TRP-9") },
    });
    nothingWritten();
  });

  it.each(["0", "-2", "1000", "dos"])("duración «%s» no es válida", async (durationHours) => {
    await expect(run({ durationHours })).resolves.toMatchObject({ status: "error", fieldErrors: { durationHours: expect.any(String) } });
    nothingWritten();
  });

  it("sin cambios o de otra empresa: no guarda", async () => {
    await expect(run()).resolves.toMatchObject({ status: "error" });
    tx.$queryRaw.mockResolvedValue([]);
    await expect(run({ destination: "Santiago" })).resolves.toMatchObject({ status: "error" });
    nothingWritten();
  });
});
