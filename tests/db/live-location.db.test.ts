import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { LIVE_LOCATION_CONSENT_VERSION } from "@/lib/domain/live-location";
import { moduleFeatureKey } from "@/lib/modules";
import { pruneExpiredRecords } from "@/lib/server/cron-maintenance";
import {
  acceptLiveConsent,
  createDeviceCode,
  getLiveBoard,
  recordLivePoint,
  removeDeviceCode,
  resolveDeviceCode,
  setLiveSharingPaused,
  withdrawLiveConsent,
} from "@/lib/server/live-location";
import { revokeAllUserSessions } from "@/lib/server/auth";
import { hashToken } from "@/lib/server/crypto";
import { consumeResetToken } from "@/lib/server/password-reset";
import { getEnabledModules } from "@/lib/server/modules";
import { connectTestDb, deferred, sleep, withTimeout } from "./helpers/db";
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

/** Ubicación en vivo del conductor (ADR-073) contra PostgreSQL real. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;
let userA: { id: string };
let driverA: string;
let driverB: string;
let seq = 0;
const userIds: string[] = [];
const previousReview = process.env.LIVE_LOCATION_LEGAL_REVIEW;

const setModule = (tenantId: string, enabled: boolean) =>
  db.tenantFeature.upsert({
    where: { tenantId_key: { tenantId, key: moduleFeatureKey("live_position") } },
    update: { enabled },
    create: { tenantId, key: moduleFeatureKey("live_position"), enabled },
  });

const makeTrip = (tenant: TestTenant, basics: TenantBasics, driverId: string | null, status = "IN_TRANSIT") =>
  db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: `ZZ-LIVE-${++seq}`,
      status: status as "IN_TRANSIT",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date(),
      driverId,
    },
  });

const point = (offsetMs = 0, latitude = 8.98) => ({ latitude, longitude: -79.52, accuracyM: 15, capturedAt: new Date(Date.now() + offsetMs) });
const send = (overrides: Partial<Parameters<typeof recordLivePoint>[0]> = {}) =>
  recordLivePoint({ tenantId: a.id, userId: userA.id, point: point(), source: "APP", ...overrides });
const stored = (tenantId = a.id) => db.tripLivePosition.findMany({ where: { tenantId }, orderBy: { capturedAt: "asc" } });

/** El consentimiento se da «antes»: los puntos de las pruebas son posteriores a él. */
async function consent(tenantId: string, userId: string) {
  await acceptLiveConsent(tenantId, userId);
  await db.driverLiveLocationConsent.update({
    where: { tenantId_userId: { tenantId, userId } },
    data: { acceptedAt: new Date(Date.now() - 2 * 3_600_000) },
  });
}

async function member(tenantId: string, label: string) {
  const user = await createTestUser(db, label);
  userIds.push(user.id);
  await db.tenantMembership.create({ data: { tenantId, userId: user.id, role: "DRIVER" } });
  const driver = await db.driver.create({ data: { tenantId, userId: user.id, code: `LIVE-${++seq}`, name: `Conductor ${label}`, license: "L" } });
  return { user, driverId: driver.id };
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  // Seguimiento y ubicación no están en Starter (AUTZ-06): estas empresas necesitan un plan que los incluya.
  a = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  b = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  const inA = await member(a.id, "vivo-a");
  userA = inA.user;
  driverA = inA.driverId;
  driverB = (await member(b.id, "vivo-b")).driverId;
});

beforeEach(async () => {
  process.env.LIVE_LOCATION_LEGAL_REVIEW = LIVE_LOCATION_CONSENT_VERSION;
  const tenantId = { in: [a.id, b.id] };
  await db.tripLivePosition.deleteMany({ where: { tenantId } });
  await db.driverLiveLocationConsent.deleteMany({ where: { tenantId } });
  await db.driverLocationDevice.deleteMany({ where: { tenantId } });
  await db.trip.deleteMany({ where: { tenantId } });
  await setModule(a.id, true);
  await setModule(b.id, true);
  await db.driver.update({ where: { id: driverA }, data: { userId: userA.id } });
});

afterAll(async () => {
  if (previousReview === undefined) delete process.env.LIVE_LOCATION_LEGAL_REVIEW;
  else process.env.LIVE_LOCATION_LEGAL_REVIEW = previousReview;
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("cuándo se guarda un punto", () => {
  it("con módulo, revisión legal, consentimiento y viaje en curso se guarda normalizado", async () => {
    const trip = await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);

    expect(await send({ point: { ...point(), latitude: 8.9800012 } })).toEqual({ stored: true });
    expect(await stored()).toMatchObject([{ tripId: trip.id, driverId: driverA, latitude: 8.98, longitude: -79.52, accuracyM: 15, source: "APP" }]);
  });

  it("sin la revisión legal no se guarda nada aunque la fila del módulo diga encendido, y el módulo ni aparece", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    delete process.env.LIVE_LOCATION_LEGAL_REVIEW;

    expect(await send()).toEqual({ stored: false, reason: "UNAVAILABLE" });
    expect(await getEnabledModules(a.id)).not.toContain("live_position");
    expect(await stored()).toHaveLength(0);
  });

  it("con el módulo apagado no se guarda", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    await setModule(a.id, false);

    expect(await send()).toEqual({ stored: false, reason: "UNAVAILABLE" });
  });

  it("sin consentimiento, con uno retirado o de otra versión no se guarda", async () => {
    await makeTrip(a, basicsA, driverA);
    expect(await send()).toEqual({ stored: false, reason: "NO_CONSENT" });

    await consent(a.id, userA.id);
    await db.driverLiveLocationConsent.updateMany({ where: { tenantId: a.id }, data: { textVersion: "vieja" } });
    expect(await send()).toEqual({ stored: false, reason: "NO_CONSENT" });

    await consent(a.id, userA.id);
    await withdrawLiveConsent(a.id, userA.id);
    expect(await send()).toEqual({ stored: false, reason: "NO_CONSENT" });
    expect(await stored()).toHaveLength(0);
  });

  it("fuera de un viaje en curso no se guarda", async () => {
    await consent(a.id, userA.id);
    for (const status of ["ASSIGNED", "DRIVER_CONFIRMED", "DELIVERY_FAILED", "DELIVERED", "CLOSED", "CANCELLED"]) {
      await db.trip.deleteMany({ where: { tenantId: a.id } });
      await makeTrip(a, basicsA, driverA, status);
      expect(await send(), status).toEqual({ stored: false, reason: "NO_ACTIVE_TRIP" });
    }
    expect(await stored()).toHaveLength(0);
  });

  it("no guarda lo capturado antes de que el viaje empezara o antes de consentir", async () => {
    const trip = await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    await db.tripEvent.create({ data: { tenantId: a.id, tripId: trip.id, fromStatus: "DRIVER_CONFIRMED", toStatus: "EN_ROUTE_TO_ORIGIN", createdAt: new Date(Date.now() - 600_000) } });

    expect(await send({ point: point(-20 * 60_000) })).toEqual({ stored: false, reason: "NO_ACTIVE_TRIP" });
    expect(await send({ point: point(-5 * 60_000) })).toEqual({ stored: true });

    await db.driverLiveLocationConsent.updateMany({ where: { tenantId: a.id }, data: { acceptedAt: new Date() } });
    expect(await send({ point: point(-2 * 60_000) })).toEqual({ stored: false, reason: "NO_CONSENT" });
  });

  it("no guarda dos puntos separados por menos de 30 s", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);

    expect(await send({ point: point(-90_000) })).toEqual({ stored: true });
    expect(await send({ point: point(-80_000) })).toEqual({ stored: false, reason: "TOO_SOON" });
    expect(await send({ point: point(-20_000) })).toEqual({ stored: true });
    expect(await stored()).toHaveLength(2);
  });

  it("una cuenta que ya no es conductor de la empresa no envía", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    await db.tenantMembership.updateMany({ where: { tenantId: a.id, userId: userA.id }, data: { active: false } });
    try {
      expect(await send()).toEqual({ stored: false, reason: "NOT_DRIVER" });
    } finally {
      await db.tenantMembership.updateMany({ where: { tenantId: a.id, userId: userA.id }, data: { active: true } });
    }
  });
});

describe("aislamiento entre empresas", () => {
  it("un conductor de A no escribe ni se ve en B, y el tablero de B no muestra nada de A", async () => {
    await makeTrip(a, basicsA, driverA);
    await makeTrip(b, basicsB, driverB);
    await consent(a.id, userA.id);

    expect(await send({ tenantId: b.id })).toEqual({ stored: false, reason: "NOT_DRIVER" });
    await send();

    expect(await stored(b.id)).toHaveLength(0);
    const boardB = await getLiveBoard(b.id);
    expect(boardB).toHaveLength(1);
    expect(boardB[0].last).toBeNull();
    expect((await getLiveBoard(a.id))[0].last).toMatchObject({ latitude: 8.98 });
  });

  it("la base rechaza un punto que apunte al viaje o al conductor de otra empresa", async () => {
    const tripB = await makeTrip(b, basicsB, driverB);
    const foreign = { tenantId: a.id, userId: userA.id, latitude: 1, longitude: 1, source: "APP", capturedAt: new Date() };
    await expect(db.tripLivePosition.create({ data: { ...foreign, tripId: tripB.id, driverId: driverA } })).rejects.toThrow(/otra empresa/);
    const tripA = await makeTrip(a, basicsA, driverA);
    await expect(db.tripLivePosition.create({ data: { ...foreign, tripId: tripA.id, driverId: driverB } })).rejects.toThrow(/otra empresa/);
  });
});

describe("tablero de operaciones", () => {
  it("si el viaje cambia de conductor no presenta como actual la posición del anterior", async () => {
    const trip = await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    await send();
    const other = await db.driver.create({ data: { tenantId: a.id, code: `LIVE-${++seq}`, name: "Relevo", license: "L" } });
    await db.trip.update({ where: { id: trip.id }, data: { driverId: other.id } });

    expect(await getLiveBoard(a.id)).toMatchObject([{ driverName: "Relevo", last: null }]);
  });

  it("la purga diaria borra antes de que un punto cumpla los 7 días que promete el texto", async () => {
    const trip = await makeTrip(a, basicsA, driverA);
    const at = (days: number) => new Date(Date.now() - days * 86_400_000);
    const base = { tenantId: a.id, tripId: trip.id, driverId: driverA, userId: userA.id, latitude: 1, longitude: 1, source: "APP" };
    await db.tripLivePosition.createMany({ data: [{ ...base, capturedAt: at(6.5) }, { ...base, capturedAt: at(5) }] });

    await pruneExpiredRecords();
    expect(await stored()).toHaveLength(1);
  });

  it("no muestra puntos vencidos aunque el mantenimiento aún no los haya borrado, y la purga los borra", async () => {
    const trip = await makeTrip(a, basicsA, driverA);
    await db.tripLivePosition.create({
      data: { tenantId: a.id, tripId: trip.id, driverId: driverA, userId: userA.id, latitude: 1, longitude: 1, source: "APP", capturedAt: new Date(Date.now() - 8 * 86_400_000) },
    });

    expect((await getLiveBoard(a.id))[0].last).toBeNull();
    await pruneExpiredRecords();
    expect(await stored()).toHaveLength(0);
  });
});

describe("retirar el consentimiento y códigos de teléfono", () => {
  it("el código resuelve a su empresa y cuenta; solo queda su hash; uno nuevo anula el anterior", async () => {
    await consent(a.id, userA.id);
    const first = await createDeviceCode(a.id, userA.id);
    expect(await resolveDeviceCode(first)).toMatchObject({ tenantId: a.id, userId: userA.id });
    expect((await db.driverLocationDevice.findFirstOrThrow({ where: { tenantId: a.id } })).codeHash).not.toContain(first);

    const second = await createDeviceCode(a.id, userA.id);
    expect(await resolveDeviceCode(first)).toBeNull();
    expect(await resolveDeviceCode(second)).not.toBeNull();

    await removeDeviceCode(a.id, userA.id);
    expect(await resolveDeviceCode(second)).toBeNull();
  });

  it("retirar borra las posiciones y el código de ese conductor solo en esa empresa", async () => {
    const trip = await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    await send();
    const code = await createDeviceCode(a.id, userA.id);
    const tripB = await makeTrip(b, basicsB, driverB);
    await db.tripLivePosition.create({ data: { tenantId: b.id, tripId: tripB.id, driverId: driverB, userId: userA.id, latitude: 1, longitude: 1, source: "APP", capturedAt: new Date() } });

    expect(await withdrawLiveConsent(a.id, userA.id)).toEqual({ withdrawn: true, deletedPositions: 1 });
    expect(await db.tripLivePosition.count({ where: { tripId: trip.id } })).toBe(0);
    expect(await resolveDeviceCode(code)).toBeNull();
    expect(await stored(b.id)).toHaveLength(1);
  });

  it("un envío que llega mientras se retira el consentimiento no deja posición guardada", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    const holding = deferred();
    const release = deferred();
    const revoking = db.$transaction(
      async (tx) => {
        await tx.driverLiveLocationConsent.updateMany({ where: { tenantId: a.id, userId: userA.id }, data: { revokedAt: new Date() } });
        holding.resolve();
        await release.promise;
      },
      { timeout: 20_000 },
    );
    await holding.promise;
    const sending = send();
    await sleep(500);
    release.resolve();
    await revoking;

    expect(await withTimeout(sending, 15_000, "envío")).toEqual({ stored: false, reason: "NO_CONSENT" });
    expect(await stored()).toHaveLength(0);
  });
});

describe("pausa, cierre de sesión y baja de la cuenta", () => {
  it("en pausa no se guarda nada, venga de la pantalla o del teléfono, ni al reanudar lo capturado en pausa", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);

    expect(await setLiveSharingPaused(a.id, userA.id, true)).toBe(true);
    expect(await send({ source: "DEVICE" })).toEqual({ stored: false, reason: "PAUSED" });
    expect(await send()).toEqual({ stored: false, reason: "PAUSED" });

    expect(await setLiveSharingPaused(a.id, userA.id, false)).toBe(true);
    expect(await send({ point: point(-5 * 60_000), source: "DEVICE" })).toEqual({ stored: false, reason: "PAUSED" });
    expect(await send()).toEqual({ stored: true });
    expect(await stored()).toHaveLength(1);
  });

  it("retirar borra las posiciones de la cuenta aunque ya no esté enlazada a la ficha de conductor", async () => {
    await makeTrip(a, basicsA, driverA);
    await consent(a.id, userA.id);
    await send();
    await db.driver.update({ where: { id: driverA }, data: { userId: null } });

    expect(await withdrawLiveConsent(a.id, userA.id)).toEqual({ withdrawn: true, deletedPositions: 1 });
    expect(await stored()).toHaveLength(0);
  });

  it("cerrar todas las sesiones anula el código del teléfono", async () => {
    await consent(a.id, userA.id);
    const code = await createDeviceCode(a.id, userA.id);

    await revokeAllUserSessions(userA.id, "user-initiated");
    expect(await resolveDeviceCode(code)).toBeNull();
  });

  it("restablecer la contraseña anula el código del teléfono", async () => {
    await consent(a.id, userA.id);
    const code = await createDeviceCode(a.id, userA.id);
    const token = `vivo-reset-${Date.now()}`;
    await db.passwordResetToken.create({ data: { userId: userA.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 600_000) } });

    expect(await consumeResetToken(token, "Otra-Clave-De-Prueba-2026!")).toMatchObject({ ok: true });
    expect(await resolveDeviceCode(code)).toBeNull();
  });
});
