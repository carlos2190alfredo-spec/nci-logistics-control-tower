import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/**
 * ADR-087 (incidencias): el tipo y la gravedad se guardan al registrar por cualquiera de los tres caminos (oficina,
 * cola genérica y cola del conductor), se corrigen después y lo encolado sin gravedad sigue valiendo.
 */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));

import type { OfflineCommand } from "@/lib/offline/protocol";
import { idleActionResult } from "@/lib/server/action-result";
import { reportIncidentAction } from "@/lib/server/actions";
import { updateIncidentDetailsAction } from "@/lib/server/incident-actions";
import { processOfflineBatch } from "@/lib/server/offline-sync";
import { SYNC_ACTION_REGISTRY } from "@/lib/server/sync-actions/registry";

const db = connectTestDb();
let tenant: TestTenant;
const users: string[] = [];
let tripId: string;
let driverUserId: string;
let driverId: string;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const latest = () => db.incident.findFirstOrThrow({ where: { tenantId: tenant.id }, orderBy: { createdAt: "desc" } });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  const basics = await createBasics(db, tenant.id);
  const ops = await createTestUser(db, "inc-ops");
  const driverUser = await createTestUser(db, "inc-driver");
  users.push(ops.id, driverUser.id);
  driverUserId = driverUser.id;
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: driverUser.id, code: "C-INC", name: "Conductor", license: "L" } })).id;
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "INC-1",
        origin: "A", destination: "B", scheduledAt: new Date(), status: "IN_TRANSIT", driverId,
      },
    })
  ).id;
  session.current = { user: { id: ops.id, name: "Operaciones" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "OPERATIONS_MANAGER" } };
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("tipo y gravedad de una incidencia", () => {
  it("la oficina los elige, escribe su descripción interna y recibe confirmación sin salir de la página", async () => {
    const result = await reportIncidentAction(
      tenant.slug,
      idleActionResult,
      form({ tripId, category: "Accidente", priority: "CRITICAL", internalDescription: "Choque leve en el patio", customerMessage: "Habrá una demora" }),
    );
    expect(result).toMatchObject({ status: "success", message: "INC-1: incidencia registrada." });
    expect(await latest()).toMatchObject({ category: "Accidente", priority: "CRITICAL", internalDescription: "Choque leve en el patio", customerMessage: "Habrá una demora" });
  });

  it("se corrigen después y queda en la auditoría", async () => {
    const incident = await latest();
    expect(
      await updateIncidentDetailsAction(tenant.slug, idleActionResult, form({ incidentId: incident.id, category: "Daño", priority: "HIGH" })),
    ).toMatchObject({ status: "success" });
    expect(await latest()).toMatchObject({ category: "Daño", priority: "HIGH" });
    const entry = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "incident.details.update" } });
    expect(entry.before).toMatchObject({ category: "Accidente", priority: "CRITICAL" });
  });

  it("la cola sin señal de la oficina los conserva; sin gravedad queda media", async () => {
    const run = (values: Record<string, string>) =>
      db.$transaction((tx) =>
        SYNC_ACTION_REGISTRY["incident.report"]!.handler(
          { userId: users[0]!, userName: "Operaciones", tenantId: tenant.id, tenantSlug: tenant.slug, role: "DISPATCHER" },
          form({ tripId, ...values }),
          tx,
        ),
      );
    await run({ category: "Clima", priority: "LOW", internalDescription: "Lluvia fuerte" });
    expect(await latest()).toMatchObject({ category: "Clima", priority: "LOW" });
    await run({ category: "Cualquier cosa", internalDescription: "Sin gravedad" });
    expect(await latest()).toMatchObject({ category: "Otro", priority: "MEDIUM" });
  });

  it("la cola del conductor los conserva y admite lo encolado sin gravedad", async () => {
    const command = (payload: Record<string, unknown>, sequence: number): OfflineCommand => ({
      schemaVersion: 1,
      idempotencyKey: randomUUID(),
      clientQueuedAt: new Date().toISOString(),
      localSequence: sequence,
      payload: { actionType: "trip.incident", tripId, internalDescription: "Desde el teléfono", ...payload } as OfflineCommand["payload"],
    });
    const results = await processOfflineBatch(
      { userId: driverUserId, userName: "Conductor", tenantId: tenant.id, tenantSlug: tenant.slug, driverId, role: "DRIVER" },
      [command({ category: "Mecánico", priority: "HIGH" }, 1), command({ category: "Retraso" }, 2)],
    );
    expect(results.map((result) => result.status)).toEqual(["ACCEPTED", "ACCEPTED"]);
    const rows = await db.incident.findMany({ where: { tenantId: tenant.id, internalDescription: "Desde el teléfono" }, orderBy: { createdAt: "asc" } });
    expect(rows.map((row) => [row.category, row.priority])).toEqual([["Mecánico", "HIGH"], ["Retraso", "MEDIUM"]]);
  });
});
