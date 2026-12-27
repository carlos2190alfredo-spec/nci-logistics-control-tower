import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, type TestTenant } from "./helpers/tenants";
import { portalNoticeFilter } from "@/lib/server/portal-search";

/** Los avisos del portal: solo los del cliente y dirigidos a él. */
const db = connectTestDb();
let a: TestTenant;
let mine: { id: string; name: string };
let other: { id: string; name: string };

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  mine = await db.customerAccount.create({ data: { tenantId: a.id, code: "CL-1", name: "Uno" } });
  other = await db.customerAccount.create({ data: { tenantId: a.id, code: "CL-2", name: "Dos" } });
  const notice = (customerAccountId: string, recipient: string, subject: string, channel: "PORTAL" | "EMAIL" = "PORTAL") =>
    db.notificationDelivery.create({ data: { tenantId: a.id, customerAccountId, channel, recipient, subject, body: "x" } });
  await notice(mine.id, "Uno", "Servicio confirmado TR-1");
  await notice(mine.id, "customer", "Solicitud SR-1 rechazada");
  await notice(mine.id, "operations", "Nueva solicitud SR-2");
  await notice(mine.id, "Carlos Conductor", "Viaje asignado TR-1");
  await notice(mine.id, "Uno", "Viaje asignado TR-2");
  await notice(mine.id, "customer", "Correo", "EMAIL");
  await notice(other.id, "customer", "De otro cliente");
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await db.$disconnect();
});

describe("avisos del portal (BD real)", () => {
  it("devuelve solo los avisos propios dirigidos al cliente", async () => {
    const rows = await db.notificationDelivery.findMany({ where: portalNoticeFilter({ tenantId: a.id, customerAccountId: mine.id }, mine.name) });
    expect(rows.map((row) => row.subject).sort()).toEqual(["Servicio confirmado TR-1", "Solicitud SR-1 rechazada"]);
  });
});
