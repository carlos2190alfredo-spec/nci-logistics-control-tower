import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const session = { userId: "", userName: "Ops", tenant: { id: "", slug: "" } };
const auth = async () => ({
  user: { id: session.userId, name: session.userName },
  tenant: { ...session.tenant, branding: null },
  membership: { role: "TENANT_OWNER" as const },
});
vi.mock("@/lib/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/auth")>()),
  requireTenantRole: vi.fn(() => auth()),
  requireTenantPermission: vi.fn(() => auth()),
}));
vi.mock("@/lib/server/audit", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/server/audit")>();
  return { ...original, audit: vi.fn(original.audit) };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

import { idleActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { assignTripAction } from "@/lib/server/actions";
import { generateDriverRecommendationAction } from "@/lib/server/driver-recommendation-actions";
import { linkDriverUserAction } from "@/lib/server/driver-link-actions";
import { saveDriverScheduleAction } from "@/lib/server/driver-schedule-actions";
import { setAssetActiveAction } from "@/lib/server/fleet-actions";
import { saveTripStopsAction } from "@/lib/server/route-actions";
import { updateDriverAction } from "@/lib/server/tenant-user-actions";
import { connectTestDb } from "./helpers/db";
import { interleave } from "./helpers/interleave";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/** DB-06, DB-07 y DB-14 (lote 8): carreras y reemplazos, con PostgreSQL real y el orden forzado. */
const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const userIds: string[] = [];
let seq = 0;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const vehicle = () => {
  const n = ++seq;
  return db.vehicle.create({ data: { tenantId: tenant.id, code: `RC-V${n}`, plate: `RC-P${n}`, type: "CAMION" } });
};
const driver = () => {
  const n = ++seq;
  return db.driver.create({ data: { tenantId: tenant.id, code: `RC-D${n}`, name: `Conductor ${n}`, license: `LIC-${n}` } });
};
const tripData = (overrides: Record<string, unknown> = {}) => ({
  tenantId: tenant.id,
  customerAccountId: basics.customerId,
  serviceTypeId: basics.serviceTypeId,
  reference: `RC-T${++seq}`,
  status: "CONFIRMED" as const,
  origin: "Colón",
  destination: "Balboa",
  scheduledAt: new Date(Date.now() + 90 * 86_400_000 + seq * 7 * 86_400_000),
  ...overrides,
});
const trip = (overrides: Record<string, unknown> = {}) => db.trip.create({ data: tripData(overrides) });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  basics = await createBasics(db, tenant.id);
  await db.serviceType.update({ where: { id: basics.serviceTypeId }, data: { requiresEquipment: false } });
  await db.tenantFeature.createMany({
    data: ["maintenance", "route_planning", "driver_recommendation"].map((key) => ({ tenantId: tenant.id, key: `module.${key}`, enabled: true })),
    skipDuplicates: true,
  });
  const owner = await createTestUser(db, "carreras");
  userIds.push(owner.id);
  session.userId = owner.id;
  session.tenant = { id: tenant.id, slug: tenant.slug };
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("asignar y desactivar a la vez (DB-06)", () => {
  it("desactivar un vehículo espera a la asignación en curso y no lo da de baja", async () => {
    const unit = await vehicle();
    await interleave(
      db,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${unit.id}::uuid FOR UPDATE`;
        await tx.trip.create({ data: tripData({ status: "ASSIGNED", vehicleId: unit.id }) });
      },
      () => setAssetActiveAction(tenant.slug, "vehicle", unit.id, false),
    );
    expect((await db.vehicle.findUniqueOrThrow({ where: { id: unit.id } })).status).toBe("AVAILABLE");
  });

  it("asignar relee el vehículo dentro de la transacción y no usa uno recién dado de baja", async () => {
    const [unit, person, journey] = [await vehicle(), await driver(), await trip()];
    const result = await interleave(
      db,
      async (tx) => {
        await tx.vehicle.update({ where: { id: unit.id }, data: { status: "INACTIVE" } });
      },
      () => assignTripAction(tenant.slug, idleActionResult, form({ tripId: journey.id, vehicleId: unit.id, driverId: person.id })),
    );
    expect(result.value).toMatchObject({ status: "error" });
    expect((await db.trip.findUniqueOrThrow({ where: { id: journey.id } })).vehicleId).toBeNull();
  });

  it("asignar ve una orden de mantenimiento bloqueante abierta mientras tanto", async () => {
    const [unit, person, journey] = [await vehicle(), await driver(), await trip()];
    const result = await interleave(
      db,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${unit.id}::uuid FOR UPDATE`;
        await tx.maintenanceOrder.create({
          data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: unit.code, type: "CORRECTIVO", description: "Frenos", blocksAsset: true },
        });
      },
      () => assignTripAction(tenant.slug, idleActionResult, form({ tripId: journey.id, vehicleId: unit.id, driverId: person.id })),
    );
    expect(result.value).toMatchObject({ status: "error", message: expect.stringContaining("Mantenimiento") });
    expect((await db.trip.findUniqueOrThrow({ where: { id: journey.id } })).vehicleId).toBeNull();
  });

  it("no se puede poner «Inactivo» a un conductor con un viaje abierto, tampoco a la vez que se le asigna", async () => {
    const person = await driver();
    const update = () =>
      updateDriverAction(tenant.slug, person.id, idleActionResult, form({ name: person.name, license: person.license, phone: "", status: "INACTIVE" }));
    const result = await interleave(
      db,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${person.id}::uuid FOR UPDATE`;
        await tx.trip.create({ data: tripData({ status: "ASSIGNED", driverId: person.id }) });
      },
      update,
    );
    expect(result.value).toMatchObject({ status: "error" });
    expect((await db.driver.findUniqueOrThrow({ where: { id: person.id } })).status).toBe("AVAILABLE");
  });
});

describe("una cuenta de conductor, una sola ficha (DB-07)", () => {
  it("dos vinculaciones a la vez: la segunda se rechaza y lo dice", async () => {
    const account = await createTestUser(db, "enlace");
    userIds.push(account.id);
    await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: account.id, role: "DRIVER" } });
    const [first, second] = [await driver(), await driver()];
    const result = await interleave(
      db,
      async (tx) => {
        await tx.driver.update({ where: { id: first.id }, data: { userId: account.id } });
      },
      () => linkDriverUserAction(tenant.slug, second.id, form({ userId: account.id })),
    );
    expect(String(result.error)).toContain("aviso=usuario-no-valido");
    expect(await db.driver.count({ where: { tenantId: tenant.id, userId: account.id } })).toBe(1);
  });
});

describe("reemplazar sin perder ni duplicar (DB-14)", () => {
  const stops = (label: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify([
      { type: "PICKUP", sequence: 0, addressText: `${label} origen`, ...extra },
      { type: "DELIVERY", sequence: 1, addressText: `${label} destino` },
    ]);
  const save = (tripId: string, value: string) =>
    saveTripStopsAction(idleActionResult, form({ tenantSlug: tenant.slug, tripId, stops: value }));
  const stopTexts = async (tripId: string) =>
    (await db.tripStop.findMany({ where: { tripId }, orderBy: { sequence: "asc" } })).map((stop) => stop.addressText);

  it("si el guardado falla, quedan las paradas anteriores", async () => {
    const journey = await trip();
    await save(journey.id, stops("A"));
    vi.mocked(audit).mockRejectedValueOnce(new Error("sin auditoría"));
    await expect(save(journey.id, stops("B"))).rejects.toThrow("sin auditoría");
    expect(await stopTexts(journey.id)).toEqual(["A origen", "A destino"]);
  });

  it("dos guardados de paradas a la vez no las duplican", async () => {
    const journey = await trip();
    await save(journey.id, stops("A"));
    await interleave(
      db,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM trips WHERE id = ${journey.id}::uuid FOR UPDATE`;
        await tx.tripStop.deleteMany({ where: { tripId: journey.id } });
        await tx.tripStop.create({ data: { tenantId: tenant.id, tripId: journey.id, type: "PICKUP", sequence: 0, addressText: "otro guardado" } });
      },
      () => save(journey.id, stops("C")),
    );
    expect(await stopTexts(journey.id)).toEqual(["C origen", "C destino"]);
  });

  it("dos guardados de horario a la vez dejan solo el último", async () => {
    const person = await driver();
    const day = (dayOfWeek: "MONDAY" | "TUESDAY") => ({ tenantId: tenant.id, driverId: person.id, dayOfWeek, startTimeLocal: "08:00", endTimeLocal: "17:00" });
    await db.driverWorkSchedule.create({ data: day("MONDAY") });
    await interleave(
      db,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${person.id}::uuid FOR UPDATE`;
        await tx.driverWorkSchedule.deleteMany({ where: { driverId: person.id } });
        await tx.driverWorkSchedule.create({ data: day("MONDAY") });
      },
      () =>
        saveDriverScheduleAction(
          tenant.slug,
          idleActionResult,
          form({ driverId: person.id, TUESDAY_start: "09:00", TUESDAY_end: "18:00", TUESDAY_active: "true" }),
        ),
    );
    expect((await db.driverWorkSchedule.findMany({ where: { driverId: person.id } })).map((row) => row.dayOfWeek)).toEqual(["TUESDAY"]);
  });

  it("dos recomendaciones a la vez no dejan sugerencias repetidas", async () => {
    const journey = await trip();
    const person = await driver();
    const suggestion = { tenantId: tenant.id, tripId: journey.id, driverId: person.id, score: 1, rank: 1, recommendationTitle: "x", explanation: "x", riskLevel: "LOW" as const, generatedBy: "RULES_ENGINE" as const };
    await db.driverAssignmentRecommendation.create({ data: suggestion });
    await interleave(
      db,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM trips WHERE id = ${journey.id}::uuid FOR UPDATE`;
        await tx.driverAssignmentRecommendation.deleteMany({ where: { tripId: journey.id } });
        await tx.driverAssignmentRecommendation.create({ data: suggestion });
      },
      () => generateDriverRecommendationAction(idleActionResult, form({ tenantSlug: tenant.slug, tripId: journey.id })),
    );
    const rows = await db.driverAssignmentRecommendation.findMany({ where: { tripId: journey.id, status: "GENERATED" }, select: { driverId: true } });
    expect(new Set(rows.map((row) => row.driverId)).size).toBe(rows.length);
  });
});
