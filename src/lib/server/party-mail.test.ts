import { beforeEach, describe, expect, it, vi } from "vitest";

/** Destinatarios, contenido y apagado por defecto de los correos al cliente y al conductor. */
const { db, send, logger } = vi.hoisted(() => ({
  db: {
    tenantSettings: { findUnique: vi.fn() },
    trip: { findFirst: vi.fn() },
    serviceRequest: { findFirst: vi.fn() },
    customerAccount: { findFirst: vi.fn() },
    customerMembership: { findFirst: vi.fn() },
    driver: { findFirst: vi.fn() },
    tenantMembership: { findFirst: vi.fn() },
  },
  send: vi.fn(),
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: send }));
vi.mock("@/lib/server/logger", () => ({ logger }));
// Los avisos dentro de la plataforma se prueban aparte (tests/db/user-notices.db.test.ts).
vi.mock("@/lib/server/event-notices", () => ({
  noticeCustomerAboutTrip: vi.fn(),
  noticeCustomerAboutRequest: vi.fn(),
  noticeDriverAboutTrip: vi.fn(),
}));

import { mailCustomerAboutRequest, mailCustomerAboutTrip, mailDriverAboutTrip } from "@/lib/server/party-mail";

const trip = {
  reference: "ACME-TR-1",
  origin: "MIT",
  destination: "Balboa <b>",
  scheduledAt: new Date("2099-03-01T13:00:00Z"),
  customerAccountId: "account-1",
  driverId: "driver-1",
  serviceRequest: { createdById: "user-portal" },
  tenant: { name: "Acme <Transportes>" },
};
const on = { notificationPrefs: { emailCustomers: true, emailDrivers: true } };
const sent = () => send.mock.calls.map((call) => call[0]);

beforeEach(() => {
  vi.clearAllMocks();
  db.tenantSettings.findUnique.mockResolvedValue(on);
  db.trip.findFirst.mockResolvedValue(trip);
  db.customerAccount.findFirst.mockResolvedValue({ contactEmail: "contacto@cliente.test" });
  db.customerMembership.findFirst.mockResolvedValue({ user: { email: "portal@cliente.test" } });
  db.driver.findFirst.mockResolvedValue({ userId: "user-driver" });
  db.tenantMembership.findFirst.mockResolvedValue({ user: { email: "conductor@acme.test" } });
});

describe("apagado por defecto", () => {
  it.each([null, { notificationPrefs: {} }])("sin preferencia (%j) no se lee ni se envía nada", async (settings) => {
    db.tenantSettings.findUnique.mockResolvedValue(settings);
    await mailCustomerAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "confirmed" });
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "assigned" });
    await mailCustomerAboutRequest({ tenantId: "t-1", requestId: "sr-1", event: "rejected", reason: "Sin cupo" });
    expect(send).not.toHaveBeenCalled();
    expect(db.trip.findFirst).not.toHaveBeenCalled();
  });

  it("cada interruptor es independiente", async () => {
    db.tenantSettings.findUnique.mockResolvedValue({ notificationPrefs: { emailDrivers: true } });
    await mailCustomerAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "confirmed" });
    expect(send).not.toHaveBeenCalled();
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "assigned" });
    expect(sent().map((mail) => mail.recipient)).toEqual(["conductor@acme.test"]);
  });
});

describe("cliente", () => {
  it("correo de contacto y usuario del portal que pidió, todo acotado a la empresa y con HTML escapado", async () => {
    await mailCustomerAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "confirmed" });
    expect(sent().map((mail) => mail.recipient)).toEqual(["contacto@cliente.test", "portal@cliente.test"]);
    expect(db.trip.findFirst.mock.calls[0][0].where).toEqual({ id: "trip-1", tenantId: "t-1" });
    expect(db.customerAccount.findFirst.mock.calls[0][0].where).toEqual({ id: "account-1", tenantId: "t-1" });
    expect(db.customerMembership.findFirst.mock.calls[0][0].where).toEqual({
      tenantId: "t-1",
      customerAccountId: "account-1",
      userId: "user-portal",
      active: true,
      user: { active: true },
    });
    const mail = sent()[0];
    expect(mail).toMatchObject({ tenantId: "t-1", customerAccountId: "account-1", channel: "EMAIL" });
    expect(mail.subject).toBe("Servicio confirmado ACME-TR-1 — Acme <Transportes>");
    expect(mail.html).toContain("Balboa &lt;b&gt;");
    expect(mail.html).toContain("Acme &lt;Transportes&gt;");
    expect(mail.html).not.toContain("<b>");
    expect(mail.body).not.toMatch(/llegada|estimad/i);
  });

  it("la misma dirección en los dos sitios recibe un solo correo", async () => {
    db.customerMembership.findFirst.mockResolvedValue({ user: { email: "Contacto@cliente.test" } });
    await mailCustomerAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "delivered" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sin ninguna dirección queda la constancia de «sin destinatario»", async () => {
    db.customerAccount.findFirst.mockResolvedValue({ contactEmail: null });
    db.customerMembership.findFirst.mockResolvedValue(null);
    await mailCustomerAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "cancelled" });
    expect(sent()).toEqual([expect.objectContaining({ recipient: "", noRecipientMessage: expect.stringContaining("cliente") })]);
  });

  it("rechazo y pedido de información llevan el texto que el cliente ya ve", async () => {
    db.serviceRequest.findFirst.mockResolvedValue({
      reference: "SR-1",
      customerAccountId: "account-1",
      createdById: null,
      tenant: { name: "Acme" },
    });
    await mailCustomerAboutRequest({ tenantId: "t-1", requestId: "sr-1", event: "rejected", reason: "No hay cupo <hoy>" });
    expect(db.serviceRequest.findFirst.mock.calls[0][0].where).toEqual({ id: "sr-1", tenantId: "t-1" });
    expect(db.customerMembership.findFirst).not.toHaveBeenCalled();
    expect(sent()[0].body).toContain("Motivo: No hay cupo <hoy>");
    expect(sent()[0].html).toContain("No hay cupo &lt;hoy&gt;");
  });
});

describe("conductor", () => {
  it("escribe al usuario activo del conductor, sin asociarlo al cliente", async () => {
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "assigned" });
    expect(db.driver.findFirst.mock.calls[0][0].where).toEqual({ id: "driver-1", tenantId: "t-1" });
    expect(db.tenantMembership.findFirst.mock.calls[0][0].where).toEqual({
      tenantId: "t-1",
      userId: "user-driver",
      active: true,
      user: { active: true },
    });
    expect(sent()).toEqual([expect.objectContaining({ recipient: "conductor@acme.test", customerAccountId: null })]);
  });

  it.each([
    ["sin cuenta unida", () => db.driver.findFirst.mockResolvedValue({ userId: null })],
    ["cuenta o acceso desactivado", () => db.tenantMembership.findFirst.mockResolvedValue(null)],
  ])("%s: constancia sin destinatario", async (_case, arrange) => {
    arrange();
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "cancelled" });
    expect(sent()).toEqual([expect.objectContaining({ recipient: "" })]);
  });

  it("a quien se le retira el viaje no se le cuenta la ruta", async () => {
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", driverId: "driver-9", event: "removed" });
    expect(db.driver.findFirst.mock.calls[0][0].where).toEqual({ id: "driver-9", tenantId: "t-1" });
    expect(sent()[0].body).not.toContain("MIT");
  });

  it("un conductor de otra empresa no recibe nada", async () => {
    db.driver.findFirst.mockResolvedValue(null);
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", driverId: "ajeno", event: "assigned" });
    expect(send).not.toHaveBeenCalled();
  });
});

it("un fallo nunca rompe la acción que ya se confirmó", async () => {
  db.trip.findFirst.mockRejectedValue(new Error("sin conexión"));
  await expect(mailCustomerAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "confirmed" })).resolves.toBeUndefined();
  expect(logger.error).toHaveBeenCalledWith("party_mail.failed", expect.objectContaining({ tenantId: "t-1" }));
});

describe("evidencia rechazada", () => {
  it("avisa al conductor del viaje sin repetir el motivo en el correo", async () => {
    await mailDriverAboutTrip({ tenantId: "t-1", tripId: "trip-1", event: "evidence_rejected" });
    expect(sent()).toEqual([
      expect.objectContaining({ recipient: "conductor@acme.test", customerAccountId: null, subject: expect.stringContaining("evidencia rechazada") }),
    ]);
  });
});
