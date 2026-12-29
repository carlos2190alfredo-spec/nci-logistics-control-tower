import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Avisos dentro de la plataforma (bloque E): quién los recibe, que cada persona solo vea los suyos de esa empresa y
 * que el enlace sea una pantalla de la propia empresa. No sale ningún correo.
 */
const { redirected } = vi.hoisted(() => ({ redirected: [] as string[] }));
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { redirected.push(url); throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("@/lib/server/mail", () => ({ trySendMail: vi.fn(async () => ({ ok: true })) }));

import { GET as unreadCount } from "@/app/api/t/[tenantSlug]/notices/unread/route";
import { sendLocalNotification } from "@/lib/providers/notifications";
import { idleActionResult } from "@/lib/server/action-result";
import { markAllNoticesReadAction, openNoticeAction } from "@/lib/server/notice-actions";
import { mailCustomerAboutTrip, mailDriverAboutTrip } from "@/lib/server/party-mail";
import { createUserNotice, listUserNotices } from "@/lib/server/user-notices";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let owner: Member;
let dispatcher: Member;
let driver: Member;
let finance: Member;
let otherOwner: Member;
let portalUserId: string;
let tripId: string;

const titles = async (userId: string, tenantId = tenant.id) => (await listUserNotices(tenantId, userId)).map((notice) => notice.title);
const unread = async (slug: string) => {
  const response = await unreadCount(new Request("http://localhost/avisos"), { params: Promise.resolve({ tenantSlug: slug }) });
  return { status: response.status, body: (await response.json()) as { unread?: number } };
};
const open = (noticeId: string, slug = tenant.slug) => {
  const data = new FormData();
  data.set("noticeId", noticeId);
  return openNoticeAction(slug, idleActionResult, data);
};

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, tenant.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  dispatcher = await createMember(db, tenant.id, "DISPATCHER");
  driver = await createMember(db, tenant.id, "DRIVER");
  finance = await createMember(db, tenant.id, "FINANCE");
  otherOwner = await createMember(db, other.id, "TENANT_OWNER");
  portalUserId = (await createTestUser(db, "portal")).id;
  await db.customerMembership.create({
    data: { tenantId: tenant.id, customerAccountId: basics.customerId, userId: portalUserId, role: "CUSTOMER_ADMIN" },
  });
  const driverRow = await db.driver.create({ data: { tenantId: tenant.id, userId: driver.userId, code: "COND-1", name: "Conductor", license: "L-1" } });
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, driverId: driverRow.id,
        reference: "ZZ-TR-1", origin: "Balboa", destination: "Tocumen", scheduledAt: new Date("2099-01-01T12:00:00Z"),
      },
    })
  ).id;
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of [tenant.id, other.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner.userId, dispatcher.userId, driver.userId, finance.userId, otherOwner.userId, portalUserId]);
  await db.$disconnect();
});

describe("quién recibe cada aviso", () => {
  it("una solicitud nueva llega a quien atiende solicitudes, no al conductor ni a finanzas ni a otra empresa", async () => {
    await sendLocalNotification({ tenantId: tenant.id, channel: "PORTAL", recipient: "operations", subject: "Nueva solicitud ZZ-SR-1", body: "Cliente base solicitó transporte." });

    expect(await titles(owner.userId)).toEqual(["Nueva solicitud ZZ-SR-1"]);
    expect(await titles(dispatcher.userId)).toEqual(["Nueva solicitud ZZ-SR-1"]);
    expect(await titles(driver.userId)).toEqual([]);
    expect(await titles(finance.userId)).toEqual([]);
    expect(await titles(otherOwner.userId, other.id)).toEqual([]);
    const [notice] = await listUserNotices(tenant.id, owner.userId);
    expect(notice.href).toBe(`/t/${tenant.slug}/requests?q=ZZ-SR-1`);
  });

  it("un correo no crea avisos en la bandeja de la oficina", async () => {
    await sendLocalNotification({ tenantId: tenant.id, channel: "EMAIL", recipient: "operaciones@zz-db.local", subject: "Nueva solicitud ZZ-SR-2", body: "x" });
    expect(await titles(owner.userId)).toHaveLength(1);
  });

  it("al conductor le llega la asignación aunque el correo esté apagado", async () => {
    await mailDriverAboutTrip({ tenantId: tenant.id, tripId, event: "assigned" });
    const [notice] = await listUserNotices(tenant.id, driver.userId);
    expect(notice).toMatchObject({ title: "Viaje asignado ZZ-TR-1", href: `/t/${tenant.slug}/driver`, readAt: null });
    expect(notice.body).toContain("Balboa → Tocumen");
    expect(await db.notificationDelivery.count({ where: { tenantId: tenant.id, recipient: { contains: "driver" } } })).toBe(0);
  });

  it("al usuario del portal le llega la confirmación de su servicio", async () => {
    await mailCustomerAboutTrip({ tenantId: tenant.id, tripId, event: "confirmed" });
    const [notice] = await listUserNotices(tenant.id, portalUserId);
    expect(notice).toMatchObject({ title: "Servicio confirmado ZZ-TR-1", href: `/t/${tenant.slug}/portal` });
  });
});

describe("cada quien ve y marca lo suyo", () => {
  it("el contador es el de quien pregunta, en esa empresa", async () => {
    actAs(driver);
    expect(await unread(tenant.slug)).toEqual({ status: 200, body: { unread: 1 } });
    expect((await unread(other.slug)).status).toBe(403);
    actAs(otherOwner);
    expect((await unread(tenant.slug)).status).toBe(403);
    expect(await unread(other.slug)).toEqual({ status: 200, body: { unread: 0 } });
    currentSession.token = "";
    expect((await unread(tenant.slug)).status).toBe(401);
  });

  it("a quien debe usar segundo factor y no lo tiene, tampoco se le contesta", async () => {
    actAs(finance);
    expect((await unread(tenant.slug)).status).toBe(403);
  });

  it("no se puede abrir ni leer el aviso de otra persona o de otra empresa", async () => {
    const [mine] = await listUserNotices(tenant.id, driver.userId);
    actAs(dispatcher);
    expect(await open(mine.id)).toMatchObject({ status: "error" });
    actAs(otherOwner);
    expect(await open(mine.id, other.slug)).toMatchObject({ status: "error" });
    expect((await listUserNotices(tenant.id, driver.userId))[0].readAt).toBeNull();
  });

  it("abrir el propio lo marca leído y lleva a su pantalla", async () => {
    const [mine] = await listUserNotices(tenant.id, driver.userId);
    actAs(driver);
    await expect(open(mine.id)).rejects.toThrow(`REDIRECT:/t/${tenant.slug}/driver`);
    expect((await listUserNotices(tenant.id, driver.userId))[0].readAt).not.toBeNull();
    expect(await unread(tenant.slug)).toEqual({ status: 200, body: { unread: 0 } });
  });

  it("un enlace hacia otra empresa no se sigue", async () => {
    await createUserNotice({ tenantId: tenant.id, userId: dispatcher.userId, kind: "prueba", title: "Ajeno", href: `/t/${other.slug}/trips` });
    const notice = (await listUserNotices(tenant.id, dispatcher.userId)).find((item) => item.title === "Ajeno")!;
    actAs(dispatcher);
    redirected.length = 0;
    expect(await open(notice.id)).toMatchObject({ status: "success" });
    expect(redirected).toEqual([]);
  });

  it("«marcar todo» no toca los avisos de los demás", async () => {
    actAs(dispatcher);
    expect(await markAllNoticesReadAction(tenant.slug, idleActionResult, new FormData())).toMatchObject({ status: "success" });
    expect(await db.userNotice.count({ where: { userId: dispatcher.userId, readAt: null } })).toBe(0);
    expect(await db.userNotice.count({ where: { userId: owner.userId, readAt: null } })).toBeGreaterThan(0);
  });
});
