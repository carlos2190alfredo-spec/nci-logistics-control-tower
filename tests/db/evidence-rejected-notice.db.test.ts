import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Rechazar la evidencia deja un aviso al conductor del viaje, uno solo aunque se rechace otra vez. */
const session = vi.hoisted(() => ({ current: null as unknown }));
const mail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/server/party-mail", () => ({ mailDriverAboutTrip: mail, mailCustomerAboutTrip: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { rejectProofAction } from "@/lib/server/actions";

const db = connectTestDb();
let tenant: TestTenant;
const users: string[] = [];
let driverUserId: string;
let tripId: string;

const reject = (reason: string) => {
  const data = new FormData();
  data.set("tripId", tripId);
  data.set("reason", reason);
  return rejectProofAction(tenant.slug, idleActionResult, data);
};

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  const basics = await createBasics(db, tenant.id);
  const ops = await createTestUser(db, "rec-ops");
  const driverUser = await createTestUser(db, "rec-conductor");
  driverUserId = driverUser.id;
  users.push(ops.id, driverUser.id);
  const driver = await db.driver.create({ data: { tenantId: tenant.id, userId: driverUser.id, code: "C-REC", name: "Conductor", license: "L" } });
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "REC-1",
      origin: "A", destination: "B", scheduledAt: new Date("2027-05-01T12:00:00Z"), status: "EVIDENCE_SUBMITTED", driverId: driver.id,
    },
  });
  tripId = trip.id;
  await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId, receiverName: "Ana", signatureSvg: "data:image/png;base64,AA==", status: "SUBMITTED" } });
  session.current = { user: { id: ops.id, name: "Operaciones" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "OPERATIONS_MANAGER" } };
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("aviso de evidencia rechazada", () => {
  it("lo crea para el conductor con el motivo y pide el correo", async () => {
    expect(await reject("Falta la foto de la entrega")).toMatchObject({ status: "success" });
    const notices = await db.userNotice.findMany({ where: { tenantId: tenant.id } });
    expect(notices).toEqual([
      expect.objectContaining({
        userId: driverUserId,
        kind: "evidence_rejected",
        title: "REC-1: evidencia rechazada",
        body: "Motivo: Falta la foto de la entrega. Vuelva a capturar la evidencia.",
        href: `/t/${tenant.slug}/driver#viaje-${tripId}`,
        readAt: null,
      }),
    ]);
    expect(mail).toHaveBeenCalledWith({ tenantId: tenant.id, tripId, event: "evidence_rejected" });
  });

  it("un segundo rechazo de la misma entrega renueva el aviso sin duplicarlo", async () => {
    await db.userNotice.updateMany({ where: { tenantId: tenant.id }, data: { readAt: new Date() } });
    await db.proofOfDelivery.updateMany({ where: { tenantId: tenant.id, tripId }, data: { status: "SUBMITTED" } });
    await db.trip.update({ where: { id: tripId }, data: { status: "EVIDENCE_SUBMITTED" } });
    expect(await reject("La firma no se lee")).toMatchObject({ status: "success" });
    const notices = await db.userNotice.findMany({ where: { tenantId: tenant.id } });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ body: "Motivo: La firma no se lee. Vuelva a capturar la evidencia.", readAt: null });
  });
});
