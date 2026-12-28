import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  type TestTenant,
} from "./helpers/tenants";

/** Correos al cliente y al conductor con consultas reales: apagados por defecto y solo con datos de la empresa. */
const sent = vi.hoisted(() => [] as { to: string; subject: string }[]);

vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
// Nada sale de la máquina: solo se anota a quién se habría escrito.
vi.mock("@/lib/server/mail", () => ({
  trySendMail: async (mail: { to: string; subject: string }) => { sent.push(mail); return { ok: true }; },
}));

import { idleActionResult } from "@/lib/server/action-result";
import { retryFailedEmails } from "@/lib/server/mail-retry";
import { mailCustomerAboutTrip, mailDriverAboutTrip } from "@/lib/server/party-mail";
import { updateEmailPrefsAction } from "@/lib/server/settings-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;
let tripId: string;
let portalEmail: string;
let driverEmail: string;

async function savePrefs(fields: Record<string, string>) {
  actAs(owner);
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return (await updateEmailPrefsAction(a.slug, idleActionResult, data)) as { status: string };
}

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  const driverMember = await createMember(db, a.id, "DRIVER");
  const portalUser = await createTestUser(db, "portal");
  users.push(owner.userId, driverMember.userId, portalUser.id);
  portalEmail = portalUser.email;
  driverEmail = (await db.user.findUniqueOrThrow({ where: { id: driverMember.userId } })).email;

  const { customerId, serviceTypeId } = await createBasics(db, a.id);
  await db.customerAccount.update({ where: { id: customerId }, data: { contactEmail: "contacto@zz-db.local" } });
  await db.customerMembership.create({ data: { tenantId: a.id, customerAccountId: customerId, userId: portalUser.id, role: "CUSTOMER_ADMIN" } });
  const driver = await db.driver.create({ data: { tenantId: a.id, code: "DR-1", name: "Uno", license: "L", userId: driverMember.userId } });
  const request = await db.serviceRequest.create({
    data: {
      tenantId: a.id, customerAccountId: customerId, serviceTypeId, createdById: portalUser.id, reference: "ZZ-SR-1",
      origin: "Origen", destination: "Destino", requestedDate: new Date("2099-03-01T13:00:00Z"), status: "CONVERTED",
    },
  });
  const trip = await db.trip.create({
    data: {
      tenantId: a.id, customerAccountId: customerId, serviceTypeId, serviceRequestId: request.id, driverId: driver.id,
      reference: "ZZ-TR-1", status: "ASSIGNED", origin: "Origen", destination: "Destino",
      scheduledAt: new Date("2099-03-01T13:00:00Z"), routePoints: [], customerVisibleStatus: "Unidad asignada",
    },
  });
  tripId = trip.id;
});

beforeEach(() => {
  sent.length = 0;
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("correos al cliente y al conductor (BD real)", () => {
  const both = async () => {
    await mailCustomerAboutTrip({ tenantId: a.id, tripId, event: "confirmed" });
    await mailDriverAboutTrip({ tenantId: a.id, tripId, event: "assigned" });
  };

  it("apagados mientras la empresa no los encienda", async () => {
    await both();
    expect(sent).toEqual([]);
    expect(await db.notificationDelivery.count({ where: { tenantId: a.id } })).toBe(0);
  });

  it("encendidos desde Ajustes: contacto, usuario del portal y conductor; queda auditado", async () => {
    expect((await savePrefs({ emailCustomers: "on", emailDrivers: "on" })).status).toBe("success");
    await both();
    expect(sent.map((mail) => mail.to).sort()).toEqual(["contacto@zz-db.local", driverEmail, portalEmail].sort());
    expect(await db.auditLog.count({ where: { tenantId: a.id, action: "tenant.email_prefs.update" } })).toBe(1);
  });

  it("otra empresa no alcanza el viaje aunque encienda sus correos", async () => {
    await db.tenantSettings.upsert({
      where: { tenantId: b.id },
      update: { notificationPrefs: { emailCustomers: true, emailDrivers: true } },
      create: { tenantId: b.id, notificationPrefs: { emailCustomers: true, emailDrivers: true } },
    });
    await mailCustomerAboutTrip({ tenantId: b.id, tripId, event: "cancelled" });
    await mailDriverAboutTrip({ tenantId: b.id, tripId, event: "cancelled" });
    expect(sent).toEqual([]);
  });

  it("apagados después de un fallo: el reintento ya no lo manda", async () => {
    await db.notificationDelivery.deleteMany({ where: { tenantId: a.id } });
    await mailCustomerAboutTrip({ tenantId: a.id, tripId, event: "confirmed" });
    await db.notificationDelivery.updateMany({ where: { tenantId: a.id }, data: { status: "FAILED" } });
    sent.length = 0;
    expect((await savePrefs({ emailDrivers: "on" })).status).toBe("success");

    await retryFailedEmails();

    expect(sent.filter((mail) => mail.subject.includes("ZZ-TR-1"))).toEqual([]);
    expect(await db.notificationDelivery.count({ where: { tenantId: a.id, status: "FAILED" } })).toBe(2);
    expect((await savePrefs({ emailCustomers: "on", emailDrivers: "on" })).status).toBe("success");
  });

  it("un conductor sin acceso activo queda como «sin destinatario»", async () => {
    await db.tenantMembership.updateMany({ where: { tenantId: a.id, role: "DRIVER" }, data: { active: false } });
    await mailDriverAboutTrip({ tenantId: a.id, tripId, event: "rescheduled" });
    expect(sent).toEqual([]);
    const row = await db.notificationDelivery.findFirstOrThrow({ where: { tenantId: a.id, recipient: "" } });
    expect(row.status).toBe("FAILED");
  });
});
