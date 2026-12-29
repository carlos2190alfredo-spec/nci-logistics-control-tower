import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/**
 * Recordatorios de vencimientos por correo (bloque E): apagados hasta que la empresa los enciende, cada persona
 * recibe lo suyo y nada se repite. El envío está sustituido: no sale ningún correo.
 */
const { mail } = vi.hoisted(() => ({ mail: vi.fn(async (_message: { to: string; subject: string; text: string }, _context?: unknown) => ({ ok: true as const })) }));
vi.mock("@/lib/server/mail", () => ({ trySendMail: mail }));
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

import { moduleFeatureKey } from "@/lib/modules";
import { idleActionResult } from "@/lib/server/action-result";
import { sendExpiryReminders } from "@/lib/server/expiry-reminders";
import { retryFailedEmails } from "@/lib/server/mail-retry";
import { updateExpiryRemindersAction } from "@/lib/server/settings-actions";

const db = connectTestDb();
const now = new Date("2026-12-29T15:00:00Z");
const day = (value: string) => new Date(`${value}T00:00:00Z`);
let tenant: TestTenant;
let owner: Member;
let compliance: Member;
let mechanic: Member;
let driver: Member;
let documentId: string;
const emails: Record<string, string> = {};

const sentTo = (member: Member) => mail.mock.calls.map((call) => call[0]).filter((message) => message.to === emails[member.userId]);
const save = (enabled: boolean) => {
  const data = new FormData();
  if (enabled) data.set("emailExpiryReminders", "on");
  return updateExpiryRemindersAction(tenant.slug, idleActionResult, data);
};

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  const basics = await createBasics(db, tenant.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  compliance = await createMember(db, tenant.id, "COMPLIANCE");
  mechanic = await createMember(db, tenant.id, "MAINTENANCE");
  driver = await createMember(db, tenant.id, "DRIVER");
  for (const member of [owner, compliance, mechanic, driver]) {
    emails[member.userId] = (await db.user.findUniqueOrThrow({ where: { id: member.userId } })).email;
  }
  for (const key of ["compliance", "maintenance", "containers"] as const) {
    await db.tenantFeature.upsert({
      where: { tenantId_key: { tenantId: tenant.id, key: moduleFeatureKey(key) } },
      update: { enabled: true },
      create: { tenantId: tenant.id, key: moduleFeatureKey(key), enabled: true },
    });
  }
  documentId = (
    await db.complianceDocument.create({
      data: {
        tenantId: tenant.id, entityType: "VEHICULO", entityId: "vehiculo", documentType: "SEGURO", name: "Póliza ZZ",
        status: "VIGENTE", expiresAt: day("2027-01-08"), alertDaysBefore: [30, 7],
      },
    })
  ).id;
  await db.maintenanceOrder.create({
    data: {
      tenantId: tenant.id, assetType: "VEHICULO", assetCode: "VH-1", type: "PREVENTIVO", status: "COMPLETADO",
      description: "Aceite", completedAt: day("2026-10-01"), nextServiceAt: day("2027-01-03"),
    },
  });
  await db.container.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, reference: "ZZ-CNT-1", operationType: "IMPORTACION",
      size: "S40", type: "SECO", pickupDeadline: day("2026-12-30"),
    },
  });
});

afterAll(async () => {
  currentSession.token = "";
  await db.complianceDocument.deleteMany({ where: { tenantId: tenant.id } });
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, [owner.userId, compliance.userId, mechanic.userId, driver.userId]);
  await db.$disconnect();
});

describe("recordatorios de vencimientos", () => {
  it("apagados por defecto: no se envía ni se reserva nada", async () => {
    await sendExpiryReminders(now);
    expect(mail).not.toHaveBeenCalled();
    expect(await db.expiryReminder.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("los enciende la empresa y queda anotado", async () => {
    actAs(owner);
    expect(await save(true)).toMatchObject({ status: "success" });
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "tenant.expiry_reminders.update" } })).toBe(1);
  });

  it("cada persona recibe en un solo correo lo que puede resolver", async () => {
    await sendExpiryReminders(now);

    expect(sentTo(owner)).toHaveLength(1);
    const all = sentTo(owner)[0].text;
    expect(all).toContain("Póliza ZZ");
    expect(all).toContain("VH-1");
    expect(all).toContain("ZZ-CNT-1");
    expect(sentTo(compliance)[0].text).toContain("Póliza ZZ");
    expect(sentTo(compliance)[0].text).not.toContain("VH-1");
    expect(sentTo(mechanic)[0].text).toContain("VH-1");
    expect(sentTo(mechanic)[0].text).not.toContain("ZZ-CNT-1");
    expect(sentTo(driver)).toHaveLength(0);
    expect(await db.expiryReminder.count({ where: { tenantId: tenant.id } })).toBe(3);
  });

  it("la siguiente corrida no repite", async () => {
    mail.mockClear();
    await sendExpiryReminders(now);
    expect(mail).not.toHaveBeenCalled();
  });

  it("al entrar en el siguiente plazo o renovar la fecha, vuelve a avisar solo de eso", async () => {
    mail.mockClear();
    await db.complianceDocument.update({ where: { id: documentId }, data: { expiresAt: day("2027-01-02") } });
    await sendExpiryReminders(now);
    expect(sentTo(compliance)).toHaveLength(1);
    expect(sentTo(compliance)[0].text).toContain("Póliza ZZ");
    expect(sentTo(mechanic)).toHaveLength(0);
  });

  it("un correo que falló no se reintenta si la empresa los apagó", async () => {
    await db.notificationDelivery.updateMany({ where: { tenantId: tenant.id }, data: { status: "FAILED" } });
    actAs(owner);
    await save(false);
    mail.mockClear();
    await retryFailedEmails(new Date());
    expect(mail.mock.calls.filter((call) => Object.values(emails).includes(call[0].to))).toHaveLength(0);
  });
});
