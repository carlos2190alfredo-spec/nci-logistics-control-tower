import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SyncAction } from "@/lib/offline/generic-protocol";
import { processSyncActionBatch } from "@/lib/server/sync-actions/processor";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Cola de oficina (ADR-066) con PostgreSQL real: una sola ejecución por clave y errores que no se reintentan. */
const db = connectTestDb();
let tenant: TestTenant;
let userId: string;
let tripId: string;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  userId = (await db.user.create({ data: { name: "Cola", email: `cola-${tenant.slug}@example.test`, passwordHash: randomUUID() } })).id;
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CL-1", name: "Cliente" } });
  const serviceType = await db.serviceType.create({ data: { tenantId: tenant.id, code: "SRV", name: "Servicio" } });
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: customer.id,
        serviceTypeId: serviceType.id,
        reference: "COLA-1",
        status: "ASSIGNED",
        origin: "A",
        destination: "B",
        scheduledAt: new Date(),
        eta: new Date(),
        customerVisibleStatus: "Unidad asignada",
        routePoints: [],
      },
    })
  ).id;
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await db.user.delete({ where: { id: userId } }).catch(() => undefined);
  await db.$disconnect();
});

function ctx() {
  return { userId, userName: "Cola", tenantId: tenant.id, tenantSlug: tenant.slug, role: "OPERATIONS_MANAGER" as const };
}

function action(actionId: string, formData: Record<string, string>): SyncAction {
  return {
    schemaVersion: 1,
    idempotencyKey: randomUUID(),
    clientQueuedAt: new Date().toISOString(),
    localSequence: 1,
    tenantSlug: tenant.slug,
    actionId,
    formData,
  };
}

describe("cola de oficina (BD real)", () => {
  it("dos envíos simultáneos de la misma acción crean una sola incidencia (DB-12)", async () => {
    for (let round = 0; round < 5; round += 1) {
      const description = `Retraso ${round}`;
      const same = action("incident.report", { tripId, category: "Retraso", internalDescription: description });
      const [first, second] = await Promise.all([processSyncActionBatch(ctx(), [same]), processSyncActionBatch(ctx(), [same])]);
      expect([first[0].status, second[0].status].sort()).toEqual(["ACCEPTED", "DUPLICATE"]);
      expect(await db.incident.count({ where: { tenantId: tenant.id, internalDescription: description } })).toBe(1);
    }
  });

  it("un código de conductor repetido se rechaza y no se reintenta (COD-07)", async () => {
    await db.driver.create({ data: { tenantId: tenant.id, code: "DR-1", name: "Uno", license: "L-1", status: "AVAILABLE" } });
    const repeated = action("driver.create", { name: "Dos", code: "DR-1", license: "L-2" });
    for (const attempt of [1, 2]) {
      const [result] = await processSyncActionBatch(ctx(), [repeated]);
      expect(result, `intento ${attempt}`).toMatchObject({ status: "REJECTED", retryable: false, errorCode: "DUPLICATE_CODE" });
    }
  });

  it("un dato inválido se rechaza y no se reintenta (COD-07)", async () => {
    const [result] = await processSyncActionBatch(ctx(), [
      action("incident.report", { tripId, category: "Retraso", internalDescription: "x".repeat(501) }),
    ]);
    expect(result).toMatchObject({ status: "REJECTED", retryable: false, errorCode: "INVALID_PAYLOAD" });
  });
});
