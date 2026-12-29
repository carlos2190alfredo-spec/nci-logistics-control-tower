import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Alertas (bloque E): una tarea del mantenimiento que falla levanta una; el equipo la reconoce y la cierra. */
vi.mock("@/lib/server/mail", () => ({
  trySendMail: vi.fn(async () => ({ ok: true })),
  sendMail: vi.fn(async () => undefined),
  describeMailError: () => ({ code: "TEST", message: "prueba" }),
}));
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
vi.mock("@/lib/server/expiry-reminders", () => ({
  sendExpiryReminders: vi.fn(async () => {
    throw new Error("falla de prueba");
  }),
}));

import { idleActionResult } from "@/lib/server/action-result";
import { acknowledgeAlertAction, closeAlertAction } from "@/lib/server/alert-actions";
import { alertMaintenance, MAINTENANCE_ALERT_DEDUPE_KEY, runMaintenance } from "@/lib/server/cron-maintenance";

const db = connectTestDb();
let tenant: TestTenant;
let support: Member;
let owner: Member;

const alert = () => db.operationalAlert.findUnique({ where: { dedupeKey: MAINTENANCE_ALERT_DEDUPE_KEY } });
const act = async (action: typeof closeAlertAction) => {
  const data = new FormData();
  data.set("alertId", (await alert())!.id);
  return action(idleActionResult, data);
};

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  await db.operationalAlert.deleteMany({ where: { dedupeKey: MAINTENANCE_ALERT_DEDUPE_KEY } });
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  support = await createMember(db, tenant.id, "TENANT_ADMIN");
  await db.user.update({ where: { id: support.userId }, data: { platformRole: "PLATFORM_SUPPORT" } });
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
});

afterAll(async () => {
  currentSession.token = "";
  await db.operationalAlert.deleteMany({ where: { dedupeKey: MAINTENANCE_ALERT_DEDUPE_KEY } });
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, [support.userId, owner.userId]);
  await db.$disconnect();
});

describe("alerta del mantenimiento diario", () => {
  it("una tarea que falla queda en el resumen y levanta la alerta", async () => {
    const summary = await runMaintenance();
    expect(summary.ok).toBe(false);
    expect(summary.failedTasks).toContain("reminders");
    expect(await alert()).toMatchObject({ status: "ACTIVE", severity: "P1", source: "maintenance" });
    expect((await alert())!.title).toContain("recordatorios de vencimientos");
  }, 60_000);

  it("alguien que no es de la plataforma no la toca", async () => {
    actAs(owner);
    await expect(act(acknowledgeAlertAction)).rejects.toThrow("REDIRECT:");
    expect((await alert())!.status).toBe("ACTIVE");
  });

  it("reconocida sigue reconocida aunque la falla se repita", async () => {
    actAs(support);
    expect(await act(acknowledgeAlertAction)).toMatchObject({ status: "success" });
    expect(await act(acknowledgeAlertAction)).toMatchObject({ status: "error" });
    await alertMaintenance(["mail"]);
    expect((await alert())!.status).toBe("ACKNOWLEDGED");
    expect(await db.auditLog.count({ where: { action: "platform.alert.acknowledge", entityId: (await alert())!.id } })).toBe(1);
  });

  it("se cierra a mano y una falla nueva la vuelve a abrir", async () => {
    actAs(support);
    expect(await act(closeAlertAction)).toMatchObject({ status: "success" });
    expect(await alert()).toMatchObject({ status: "RESOLVED" });
    await alertMaintenance(["mail"]);
    expect(await alert()).toMatchObject({ status: "ACTIVE", resolvedAt: null });
  });

  it("una corrida sin fallos la cierra sola", async () => {
    await alertMaintenance([]);
    expect((await alert())!.status).toBe("RESOLVED");
  });
});
