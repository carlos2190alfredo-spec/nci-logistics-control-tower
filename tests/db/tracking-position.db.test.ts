import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCATION_CONSENT_VERSION } from "@/lib/domain/driver-position";
import { moduleFeatureKey, type OptionalModuleKey } from "@/lib/modules";
import { createOpaqueToken, hashToken } from "@/lib/server/crypto";

// El envío real de correo se sustituye: aquí se prueba qué se envía y cuántas veces, no el SMTP.
const sent: Array<{ to: string; subject: string; text: string; html?: string }> = [];
vi.mock("@/lib/server/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/mail")>()),
  trySendMail: vi.fn(async (opts: { to: string; subject: string; text: string; html?: string }) => {
    sent.push(opts);
    return { ok: true as const };
  }),
}));

import { pruneExpiredRecords } from "@/lib/server/cron-maintenance";
import { getTripPositions } from "@/lib/server/driver-position-data";
import { trySendMail } from "@/lib/server/mail";
import { retryFailedEmails } from "@/lib/server/mail-retry";
import { processOfflineBatch } from "@/lib/server/offline-sync";
import { notifyTrackingMilestone } from "@/lib/server/tracking-notify";
import { getPublicTracking, getTripTrackingLinks } from "@/lib/server/tracking-data";
import { connectTestDb } from "./helpers/db";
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

/** Seguimiento al cliente final (ADR-043) y posición del conductor (ADR-044) contra PostgreSQL real. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let driverUser: { id: string; email: string };
let driverId: string;
let seq = 0;
const userIds: string[] = [];

const setModule = (tenantId: string, key: OptionalModuleKey, enabled: boolean) =>
  db.tenantFeature.upsert({
    where: { tenantId_key: { tenantId, key: moduleFeatureKey(key) } },
    update: { enabled },
    create: { tenantId, key: moduleFeatureKey(key), enabled },
  });

const makeTrip = (tenant: TestTenant, basics: TenantBasics, status: "ASSIGNED" | "DRIVER_CONFIRMED" | "DELIVERED", withDriver = false) =>
  db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: `ZZ-TRK-${++seq}`,
      status,
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date("2026-12-01T12:00:00Z"),
      ...(withDriver ? { driverId } : {}),
    },
  });

const makeLink = async (tenant: TestTenant, tripId: string, overrides: Partial<{ email: string | null; expiresAt: Date; revokedAt: Date | null }> = {}) => {
  const token = createOpaqueToken();
  const row = await db.trackingLink.create({
    data: {
      tenantId: tenant.id,
      tripId,
      tokenHash: hashToken(token),
      recipientEmail: overrides.email === undefined ? "cliente@example.com" : overrides.email,
      createdById: driverUser.id,
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 86_400_000),
      revokedAt: overrides.revokedAt ?? null,
    },
  });
  return { token, id: row.id };
};

function transitionCommand(tripId: string, nextStatus: string, position?: Record<string, unknown>, sequence = 0) {
  const queued = new Date();
  return {
    schemaVersion: 1 as const,
    idempotencyKey: randomUUID(),
    clientQueuedAt: queued.toISOString(),
    localSequence: sequence,
    payload: {
      actionType: "trip.transition" as const,
      tripId,
      nextStatus: nextStatus as "DRIVER_CONFIRMED",
      ...(position ? { position: { capturedAt: new Date(queued.getTime() - 5000).toISOString(), ...position } as never } : {}),
    },
  };
}

const ctx = () => ({
  userId: driverUser.id,
  userName: "Conductor de prueba",
  tenantId: a.id,
  tenantSlug: a.slug,
  driverId,
  role: "DRIVER" as const,
});

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  // Seguimiento y ubicación no están en Starter (AUTZ-06): estas empresas necesitan un plan que los incluya.
  a = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  b = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basicsA = await createBasics(db, a.id);
  driverUser = await createTestUser(db, "driver");
  userIds.push(driverUser.id);
  const driver = await db.driver.create({
    data: { tenantId: a.id, userId: driverUser.id, code: "DRV-TRK", name: "Conductor de prueba", license: "LIC-1" },
  });
  driverId = driver.id;
});

beforeEach(() => {
  sent.length = 0;
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("enlace de seguimiento público (BD real)", () => {
  it("con el módulo encendido, el token válido devuelve solo lo mínimo", async () => {
    await setModule(a.id, "tracking", true);
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED", true);
    await db.tripEvent.create({
      data: { tenantId: a.id, tripId: trip.id, toStatus: "DRIVER_CONFIRMED", note: "NOTA INTERNA DEL CONDUCTOR", reason: "MOTIVO INTERNO", visibleToCustomer: true },
    });
    await db.tripEvent.create({ data: { tenantId: a.id, tripId: trip.id, toStatus: "ASSIGNED", visibleToCustomer: false } });
    const { token } = await makeLink(a, trip.id);

    const result = await getPublicTracking(token);
    expect(result).not.toBeNull();
    expect(result?.reference).toBe(trip.reference);
    expect(result?.timeline).toHaveLength(1);
    // Nada que identifique al conductor, la unidad, las notas ni las posiciones.
    const dump = JSON.stringify(result);
    for (const forbidden of ["NOTA INTERNA", "MOTIVO INTERNO", "Conductor de prueba", "DRV-TRK", "LIC-1", driverId, "latitude"]) {
      expect(dump).not.toContain(forbidden);
    }
    expect(Object.keys(result!).sort()).toEqual(["destination", "eta", "isCancelled", "isFinal", "origin", "reference", "statusLabel", "tenantName", "timeline"]);
  });

  it("el mismo resultado nulo para token inexistente, vencido, revocado o de forma inválida", async () => {
    await setModule(a.id, "tracking", true);
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    const expired = await makeLink(a, trip.id, { expiresAt: new Date(Date.now() - 1000) });
    const revoked = await makeLink(a, trip.id, { revokedAt: new Date() });
    expect(await getPublicTracking(expired.token)).toBeNull();
    expect(await getPublicTracking(revoked.token)).toBeNull();
    expect(await getPublicTracking(createOpaqueToken())).toBeNull();
    expect(await getPublicTracking("../../etc/passwd")).toBeNull();
    expect(await getPublicTracking("")).toBeNull();
  });

  it("si la empresa apaga el módulo, los enlaces dejan de servir", async () => {
    await setModule(a.id, "tracking", true);
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    const { token } = await makeLink(a, trip.id);
    expect(await getPublicTracking(token)).not.toBeNull();
    await setModule(a.id, "tracking", false);
    expect(await getPublicTracking(token)).toBeNull();
    await setModule(a.id, "tracking", true);
  });

  it("los enlaces de un tenant no se listan desde otro", async () => {
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    await makeLink(a, trip.id);
    expect((await getTripTrackingLinks(a.id, [trip.id])).get(trip.id)).toHaveLength(1);
    expect((await getTripTrackingLinks(b.id, [trip.id])).size).toBe(0);
  });

  it("el hash del token es único y el token nunca se guarda en claro", async () => {
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    const { token, id } = await makeLink(a, trip.id);
    const row = await db.trackingLink.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(row)).not.toContain(token);
    await expect(
      db.trackingLink.create({ data: { tenantId: a.id, tripId: trip.id, tokenHash: row.tokenHash, createdById: driverUser.id, expiresAt: new Date(Date.now() + 1000) } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("correos en hitos (BD real)", () => {
  it("envía una vez por enlace e hito aunque se repita la misma transición", async () => {
    await setModule(a.id, "tracking", true);
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    await makeLink(a, trip.id);
    await notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" });
    await notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" });
    await Promise.all([
      notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" }),
      notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" }),
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("cliente@example.com");
    expect(sent[0].subject).toContain(trip.reference);
    // El hito siguiente sí envía; los estados que no son hito no.
    await notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "DELIVERED" });
    await notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "ARRIVED_AT_ORIGIN" });
    expect(sent).toHaveLength(2);
  });

  it("no envía con el módulo apagado, ni a enlaces revocados, vencidos o sin correo", async () => {
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    await makeLink(a, trip.id);
    await setModule(a.id, "tracking", false);
    await notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "DELIVERED" });
    expect(sent).toHaveLength(0);

    await setModule(a.id, "tracking", true);
    const other = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    await makeLink(a, other.id, { revokedAt: new Date() });
    await makeLink(a, other.id, { expiresAt: new Date(Date.now() - 1000) });
    await makeLink(a, other.id, { email: null });
    await notifyTrackingMilestone({ tenantId: a.id, tripId: other.id, toStatus: "DELIVERED" });
    expect(sent).toHaveLength(0);
  });

  it("si el correo falla, el mantenimiento lo reintenta, pero no a un enlace ya revocado (INT-12)", async () => {
    await setModule(a.id, "tracking", true);
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    await makeLink(a, trip.id);
    await makeLink(a, trip.id, { email: "segundo@example.com" });
    const down = { ok: false as const, code: "ECONNREFUSED", message: "sin SMTP" };
    vi.mocked(trySendMail).mockResolvedValueOnce(down).mockResolvedValueOnce(down);
    await notifyTrackingMilestone({ tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" });
    expect(await db.notificationDelivery.count({ where: { tenantId: a.id, status: "FAILED" } })).toBe(2);

    await db.trackingLink.updateMany({ where: { tripId: trip.id, recipientEmail: "segundo@example.com" }, data: { revokedAt: new Date() } });
    await retryFailedEmails();
    expect(sent.map((mail) => mail.to)).toEqual(["cliente@example.com"]);
    expect(await db.notificationDelivery.count({ where: { tenantId: a.id, status: "SENT" } })).toBe(1);
  });

  it("un tenant no avisa por los enlaces de un viaje ajeno", async () => {
    await setModule(a.id, "tracking", true);
    await setModule(b.id, "tracking", true);
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED");
    await makeLink(a, trip.id);
    await notifyTrackingMilestone({ tenantId: b.id, tripId: trip.id, toStatus: "DELIVERED" });
    expect(sent).toHaveLength(0);
  });
});

describe("posición del conductor al cambiar de estado (BD real)", () => {
  const position = { latitude: 8.983333, longitude: -79.516667, accuracyM: 12.4 };

  async function consent(revokedAt: Date | null = null, textVersion = LOCATION_CONSENT_VERSION) {
    await db.driverLocationConsent.upsert({
      where: { tenantId_userId: { tenantId: a.id, userId: driverUser.id } },
      create: { tenantId: a.id, userId: driverUser.id, textVersion, revokedAt },
      update: { textVersion, revokedAt },
    });
  }

  it("con módulo y consentimiento vigentes guarda la lectura minimizada ligada al evento", async () => {
    await setModule(a.id, "driver_position", true);
    await consent();
    const trip = await makeTrip(a, basicsA, "ASSIGNED", true);
    const [result] = await processOfflineBatch(ctx(), [transitionCommand(trip.id, "DRIVER_CONFIRMED", position)]);
    expect(result.status).toBe("ACCEPTED");
    const rows = await db.tripStatusPosition.findMany({ where: { tripId: trip.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenantId: a.id, driverId, toStatus: "DRIVER_CONFIRMED", latitude: 8.98333, longitude: -79.51667, accuracyM: 12 });
    expect(rows[0].tripEventId).toBe(result.serverEventId);
    expect((await getTripPositions(a.id, [trip.id])).get(trip.id)).toHaveLength(1);
    expect((await getTripPositions(b.id, [trip.id])).size).toBe(0);
  });

  it.each([
    ["sin consentimiento", async () => db.driverLocationConsent.deleteMany({ where: { tenantId: a.id } }), true],
    ["con consentimiento retirado", async () => consent(new Date()), true],
    ["con consentimiento de una versión vieja del texto", async () => consent(null, "2025-vieja"), true],
    ["con el módulo apagado", async () => { await consent(); await setModule(a.id, "driver_position", false); }, false],
  ])("%s: el cambio de estado se aplica pero NO se guarda posición", async (_name, arrange, moduleOn) => {
    await setModule(a.id, "driver_position", true);
    await arrange();
    const trip = await makeTrip(a, basicsA, "ASSIGNED", true);
    const [result] = await processOfflineBatch(ctx(), [transitionCommand(trip.id, "DRIVER_CONFIRMED", position)]);
    expect(result.status).toBe("ACCEPTED");
    expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);
    if (!moduleOn) await setModule(a.id, "driver_position", true);
  });

  it("si el conductor retira el consentimiento mientras se procesa la transición, no queda ninguna posición", async () => {
    await setModule(a.id, "driver_position", true);
    await consent();
    const trip = await makeTrip(a, basicsA, "ASSIGNED", true);
    // La retirada está en curso (sin confirmar) cuando llega el lote: la lectura previa aún ve el consentimiento
    // vigente, pero el bloqueo dentro de la transacción espera a la retirada y la ve confirmada.
    const revoking = db.$transaction(async (tx) => {
      await tx.driverLocationConsent.updateMany({ where: { tenantId: a.id, userId: driverUser.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await tx.tripStatusPosition.deleteMany({ where: { tenantId: a.id, driverId } });
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const [result] = await processOfflineBatch(ctx(), [transitionCommand(trip.id, "DRIVER_CONFIRMED", position)]);
    await revoking;
    expect(result.status).toBe("ACCEPTED");
    expect((await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status).toBe("DRIVER_CONFIRMED");
    expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);
  });

  it("una lectura inválida no bloquea el cambio de estado", async () => {
    await setModule(a.id, "driver_position", true);
    await consent();
    const trip = await makeTrip(a, basicsA, "ASSIGNED", true);
    const [result] = await processOfflineBatch(ctx(), [transitionCommand(trip.id, "DRIVER_CONFIRMED", { latitude: 999, longitude: 0 })]);
    expect(result.status).toBe("ACCEPTED");
    expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);
    expect((await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status).toBe("DRIVER_CONFIRMED");
  });

  it("la base rechaza coordenadas o precisión fuera de rango", async () => {
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED", true);
    const event = await db.tripEvent.create({ data: { tenantId: a.id, tripId: trip.id, toStatus: "DRIVER_CONFIRMED" } });
    const base = { tenantId: a.id, tripId: trip.id, tripEventId: event.id, driverId, toStatus: "DRIVER_CONFIRMED" as const, capturedAt: new Date() };
    for (const bad of [{ latitude: 91, longitude: 0 }, { latitude: 0, longitude: -181 }, { latitude: 0, longitude: 0, accuracyM: -1 }]) {
      await expect(db.tripStatusPosition.create({ data: { ...base, ...bad } })).rejects.toBeTruthy();
    }
    expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);
  });

  it("la purga borra solo las posiciones pasado el plazo de retención", async () => {
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED", true);
    const [oldEvent, newEvent] = await Promise.all([
      db.tripEvent.create({ data: { tenantId: a.id, tripId: trip.id, toStatus: "DRIVER_CONFIRMED" } }),
      db.tripEvent.create({ data: { tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" } }),
    ]);
    const mk = (tripEventId: string, createdAt: Date) =>
      db.tripStatusPosition.create({
        data: { tenantId: a.id, tripId: trip.id, tripEventId, driverId, toStatus: "DRIVER_CONFIRMED", latitude: 8.9, longitude: -79.5, capturedAt: createdAt, createdAt },
      });
    await mk(oldEvent.id, new Date(Date.now() - 91 * 86_400_000));
    await mk(newEvent.id, new Date(Date.now() - 89 * 86_400_000));
    const summary = await pruneExpiredRecords();
    expect(summary.tripPositions).toBeGreaterThanOrEqual(1);
    const left = await db.tripStatusPosition.findMany({ where: { tripId: trip.id } });
    expect(left).toHaveLength(1);
    expect(left[0].tripEventId).toBe(newEvent.id);
  });

  it("al borrar un viaje caen en cascada sus enlaces, avisos y posiciones", async () => {
    const trip = await makeTrip(a, basicsA, "DRIVER_CONFIRMED", true);
    const link = await makeLink(a, trip.id);
    await db.trackingNotification.create({ data: { linkId: link.id, toStatus: "IN_TRANSIT" } });
    const event = await db.tripEvent.create({ data: { tenantId: a.id, tripId: trip.id, toStatus: "IN_TRANSIT" } });
    await db.tripStatusPosition.create({
      data: { tenantId: a.id, tripId: trip.id, tripEventId: event.id, driverId, toStatus: "IN_TRANSIT", latitude: 1, longitude: 1, capturedAt: new Date() },
    });
    await db.trip.delete({ where: { id: trip.id } });
    expect(await db.trackingLink.count({ where: { id: link.id } })).toBe(0);
    expect(await db.trackingNotification.count({ where: { linkId: link.id } })).toBe(0);
    expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);
  });
});
