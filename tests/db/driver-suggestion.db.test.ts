import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, type TestTenant } from "./helpers/tenants";

/** Sugerencia de conductor: aceptarla asignando, asignar a otro con motivo y descartarla (ADR-086). */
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

import { idleActionResult } from "@/lib/server/action-result";
import { assignTripAction } from "@/lib/server/actions";
import { dismissDriverRecommendationAction } from "@/lib/server/driver-recommendation-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;
let outsider: Member;
let basics: Awaited<ReturnType<typeof createBasics>>;
let seq = 0;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

/** Un viaje con su unidad, dos conductores y la sugerencia del primero. */
async function scenario() {
  const n = ++seq;
  const vehicle = await db.vehicle.create({ data: { tenantId: a.id, code: `SG-V${n}`, plate: `SG-P${n}`, type: "CAMION" } });
  const [suggested, other] = await Promise.all(
    ["S", "O"].map((key) => db.driver.create({ data: { tenantId: a.id, code: `SG-${key}${n}`, name: `Conductor ${key}${n}`, license: "L" } })),
  );
  const trip = await db.trip.create({
    data: {
      tenantId: a.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: `SG-T${n}`,
      status: "CONFIRMED", origin: "Colón", destination: "Balboa", scheduledAt: new Date(Date.now() + (90 + n * 7) * 86_400_000),
    },
  });
  const recommendation = await db.driverAssignmentRecommendation.create({
    data: {
      tenantId: a.id, tripId: trip.id, driverId: suggested!.id, score: 80, rank: 1,
      recommendationTitle: "Conductor — Score 80", explanation: "x", riskLevel: "LOW", generatedBy: "RULES_ENGINE",
    },
  });
  const assign = (driverId: string, extra: Record<string, string> = {}) =>
    assignTripAction(a.slug, idleActionResult, form({ tripId: trip.id, vehicleId: vehicle.id, driverId, ...extra }));
  const stored = () => db.driverAssignmentRecommendation.findUniqueOrThrow({ where: { id: recommendation.id } });
  return { trip, suggested: suggested!, other: other!, recommendation, assign, stored };
}

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, a.id);
  await db.serviceType.update({ where: { id: basics.serviceTypeId }, data: { requiresEquipment: false } });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  outsider = await createMember(db, b.id, "TENANT_OWNER");
  users.push(owner.userId, outsider.userId);
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("sugerencia de conductor (BD real)", () => {
  it("asignar al sugerido la marca como aceptada", async () => {
    actAs(owner);
    const s = await scenario();
    expect(await s.assign(s.suggested.id)).toMatchObject({ status: "success" });
    const saved = await s.stored();
    expect(saved.status).toBe("ACCEPTED");
    expect(saved.acceptedAt).not.toBeNull();
  });

  it("asignar a otro pide el motivo y lo guarda", async () => {
    actAs(owner);
    const s = await scenario();
    expect(await s.assign(s.other.id)).toMatchObject({ status: "error", message: expect.stringContaining("motivo") });
    expect((await db.trip.findUniqueOrThrow({ where: { id: s.trip.id } })).driverId).toBeNull();
    expect(await s.assign(s.other.id, { overrideReason: "Conoce la ruta" })).toMatchObject({ status: "success" });
    expect(await s.stored()).toMatchObject({ status: "OVERRIDDEN", overrideReason: "Conoce la ruta", acceptedAt: null });
  });

  it("descartarla deja asignar sin motivo, y otra empresa no puede tocarla", async () => {
    const s = await scenario();
    actAs(outsider);
    expect(await dismissDriverRecommendationAction(b.slug, idleActionResult, form({ recommendationId: s.recommendation.id }))).toMatchObject({ status: "error" });
    expect((await s.stored()).status).toBe("GENERATED");
    actAs(owner);
    expect(await dismissDriverRecommendationAction(a.slug, idleActionResult, form({ recommendationId: s.recommendation.id }))).toMatchObject({ status: "success" });
    expect((await s.stored()).dismissedAt).not.toBeNull();
    expect(await s.assign(s.other.id)).toMatchObject({ status: "success" });
    expect((await s.stored()).status).toBe("DISMISSED");
  });
});
