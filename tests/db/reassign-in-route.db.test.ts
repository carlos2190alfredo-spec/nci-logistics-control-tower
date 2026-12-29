import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * ADR-072: cambio de unidad o conductor con el viaje en la calle. Guardas, aislamiento, cola sin conexión del conductor
 * anterior y las fotos que tomó antes del cambio.
 */
const session = vi.hoisted(() => ({ current: null as unknown, api: null as unknown }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("@/lib/server/api-tenant", () => ({ getApiTenantPermission: async () => session.api }));
vi.mock("@/lib/server/http-security", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/http-security")>()),
  verifyMutationOrigin: () => ({ ok: true }),
  clientIpFrom: () => "127.0.0.1",
}));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: async () => ({ allowed: true }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
vi.mock("@/lib/server/tracking-notify", () => ({ notifyTrackingMilestone: vi.fn() }));
// El almacenamiento y el antivirus no son el objeto de la prueba: el archivo queda AVAILABLE en la base.
vi.mock("@/lib/server/storage", () => ({
  MAX_UPLOAD_FILE_BYTES: 3 * 1024 * 1024,
  UploadRejectedError: class extends Error {},
  getStorageBucket: () => "test",
  validateUploadedFile: async (file: File) => ({ buffer: Buffer.from("x"), mimeType: "image/jpeg", filename: file.name }),
}));
vi.mock("@/lib/server/file-pipeline", () => ({
  processUploadThroughPipeline: async (input: { tenantId: string; tripId: string; uploadedById: string; filename: string; targetKey: string }) => {
    const row = await db.fileAttachment.create({
      data: {
        tenantId: input.tenantId, tripId: input.tripId, uploadedById: input.uploadedById, filename: input.filename,
        mimeType: "image/jpeg", sizeBytes: 1, status: "AVAILABLE", bucket: "test", quarantineKey: `q/${input.targetKey}`, objectKey: input.targetKey,
      },
    });
    return { verdict: "CLEAN", fileAttachmentId: row.id, objectKey: input.targetKey, sizeBytes: 1 };
  },
}));

import { POST } from "@/app/api/t/[tenantSlug]/driver/attachment/route";
import { idleActionResult } from "@/lib/server/action-result";
import { LIVE_LOCATION_CONSENT_VERSION } from "@/lib/domain/live-location";
import { moduleFeatureKey } from "@/lib/modules";
import { getLiveBoard, recordLivePoint } from "@/lib/server/live-location";
import { linkPreviousDriverEvidence } from "@/lib/server/late-evidence";
import { processOfflineBatch } from "@/lib/server/offline-sync";
import { reassignInRouteAction } from "@/lib/server/reassign-actions";
import type { OfflineCommand } from "@/lib/offline/protocol";

const db = connectTestDb();
const HOUR = 3600 * 1000;
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
const users: string[] = [];
const who = {} as Record<"ana" | "beto" | "carla", { userId: string; driverId: string; code: string }>;
const vehicle = {} as Record<"v1" | "v2" | "v3", string>;
let foreignDriver: string;
let n = 0;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

/** Un viaje en la calle con Ana y V1, con su historial (asignado hace 5 h, salió hace 4 h). */
async function tripInRoute(status: "IN_TRANSIT" | "DELIVERY_IN_PROGRESS" | "ASSIGNED" | "DELIVERED" = "IN_TRANSIT") {
  n += 1;
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: `RUTA-${n}`,
      origin: "A", destination: "B", scheduledAt: new Date(Date.now() - 4 * HOUR), status, expectedDuration: 6 * 3600,
      driverId: who.ana.driverId, vehicleId: vehicle.v1,
    },
  });
  await db.tripAssignment.create({
    data: { tenantId: tenant.id, tripId: trip.id, vehicleId: vehicle.v1, driverId: who.ana.driverId, scheduledAt: trip.scheduledAt, createdAt: new Date(Date.now() - 5 * HOUR) },
  });
  if (status !== "ASSIGNED") {
    await db.tripEvent.create({ data: { tenantId: tenant.id, tripId: trip.id, fromStatus: "DRIVER_CONFIRMED", toStatus: "EN_ROUTE_TO_ORIGIN", createdAt: new Date(Date.now() - 4 * HOUR) } });
  }
  return trip;
}

const change = (tripId: string, values: Partial<Record<"vehicleId" | "driverId" | "reason", string>> = {}) =>
  reassignInRouteAction(tenant.slug, idleActionResult, form({ tripId, vehicleId: vehicle.v1, driverId: who.beto.driverId, reason: "Se averió la unidad", ...values }));

/** Los viajes de cada prueba se cierran al empezar la siguiente para que no choquen en la agenda. */
beforeEach(async () => {
  await db.trip.updateMany({ where: { tenantId: tenant.id }, data: { status: "CANCELLED" } });
});

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  // Seguimiento y ubicación no están en Starter (AUTZ-06): estas empresas necesitan un plan que los incluya.
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  // Sin equipo obligatorio: las pruebas cambian conductor y vehículo.
  await db.serviceType.updateMany({ where: { tenantId: tenant.id }, data: { requiresEquipment: false } });
  const ops = await createTestUser(db, "ruta-ops");
  users.push(ops.id);
  for (const [key, code] of [["ana", "C-ANA"], ["beto", "C-BETO"], ["carla", "C-CARLA"]] as const) {
    const user = await createTestUser(db, `ruta-${key}`);
    users.push(user.id);
    const driver = await db.driver.create({ data: { tenantId: tenant.id, userId: user.id, code, name: code, license: "L" } });
    who[key] = { userId: user.id, driverId: driver.id, code };
  }
  for (const key of ["v1", "v2", "v3"] as const) {
    vehicle[key] = (await db.vehicle.create({ data: { tenantId: tenant.id, code: key.toUpperCase(), plate: `${key}-placa`, type: "CAMION" } })).id;
  }
  foreignDriver = (await db.driver.create({ data: { tenantId: other.id, code: "AJENO", name: "Ajeno", license: "L" } })).id;
  session.current = { user: { id: ops.id, name: "Despacho" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "DISPATCHER" } };
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("cambio en ruta", () => {
  it("cambia el conductor sin mover el estado; el anterior deja de ver el viaje; queda motivo interno y auditoría", async () => {
    const trip = await tripInRoute();
    await db.tripAssignment.updateMany({ where: { tripId: trip.id, active: true }, data: { notes: "Llamar antes de llegar" } });
    expect(await change(trip.id)).toMatchObject({ status: "success" });
    expect(await db.tripAssignment.findFirstOrThrow({ where: { tripId: trip.id, active: true } })).toMatchObject({ notes: "Llamar antes de llegar" });

    expect(await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({ status: "IN_TRANSIT", driverId: who.beto.driverId, vehicleId: vehicle.v1 });
    expect(await db.trip.count({ where: { tenantId: tenant.id, id: trip.id, driverId: who.ana.driverId } })).toBe(0);
    const event = await db.tripEvent.findFirstOrThrow({ where: { tripId: trip.id, note: { startsWith: "Cambio en ruta:" } } });
    expect(event).toMatchObject({ fromStatus: "IN_TRANSIT", toStatus: "IN_TRANSIT", visibleToCustomer: false, reason: "Se averió la unidad" });
    expect(event.note).toBe("Cambio en ruta: conductor C-ANA → C-BETO.");
    expect(await db.tripAssignment.count({ where: { tripId: trip.id, active: true, driverId: who.beto.driverId } })).toBe(1);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "trip.reassign_in_route", entityId: trip.id } })).toBe(1);
  });

  it("con ubicación en vivo (ADR-073), la posición del conductor anterior no pasa por la del nuevo", async () => {
    const review = process.env.LIVE_LOCATION_LEGAL_REVIEW;
    process.env.LIVE_LOCATION_LEGAL_REVIEW = LIVE_LOCATION_CONSENT_VERSION;
    try {
      await db.tenantFeature.create({ data: { tenantId: tenant.id, key: moduleFeatureKey("live_position"), enabled: true } });
      for (const { userId } of [who.ana, who.beto]) {
        await db.tenantMembership.create({ data: { tenantId: tenant.id, userId, role: "DRIVER" } });
        await db.driverLiveLocationConsent.create({
          data: { tenantId: tenant.id, userId, textVersion: LIVE_LOCATION_CONSENT_VERSION, acceptedAt: new Date(Date.now() - 6 * HOUR) },
        });
      }
      const send = (userId: string, latitude: number, agoMs: number) =>
        recordLivePoint({ tenantId: tenant.id, userId, source: "APP", point: { latitude, longitude: -79.5, accuracyM: 10, capturedAt: new Date(Date.now() - agoMs) } });
      const trip = await tripInRoute();
      const row = async () => (await getLiveBoard(tenant.id)).find((item) => item.tripId === trip.id);

      expect(await send(who.ana.userId, 9.1, 60_000)).toEqual({ stored: true });
      expect((await row())?.last?.latitude).toBeCloseTo(9.1);
      expect(await change(trip.id)).toMatchObject({ status: "success" });

      // Ni el relevado sigue aportando, ni se muestra su último punto, ni entra lo que el nuevo capturó antes del cambio.
      expect(await send(who.ana.userId, 9.2, 0)).toEqual({ stored: false, reason: "NO_ACTIVE_TRIP" });
      expect((await row())?.last).toBeNull();
      expect(await send(who.beto.userId, 9.3, 30 * 60_000)).toEqual({ stored: false, reason: "NO_ACTIVE_TRIP" });
      expect(await send(who.beto.userId, 9.4, 0)).toEqual({ stored: true });
      expect((await row())?.last?.latitude).toBeCloseTo(9.4);
    } finally {
      if (review === undefined) delete process.env.LIVE_LOCATION_LEGAL_REVIEW;
      else process.env.LIVE_LOCATION_LEGAL_REVIEW = review;
    }
  });

  it("exige motivo y algún cambio, y solo con el viaje en la calle", async () => {
    const trip = await tripInRoute();
    expect(await change(trip.id, { reason: "" })).toMatchObject({ status: "error" });
    expect(await change(trip.id, { driverId: who.ana.driverId })).toMatchObject({ status: "error", message: expect.stringContaining("No hay ningún cambio") });
    for (const status of ["ASSIGNED", "DELIVERED"] as const) {
      await db.trip.update({ where: { id: trip.id }, data: { status } });
      expect(await change(trip.id)).toMatchObject({ status: "error", message: expect.stringContaining("No se puede cambiar en ruta") });
    }
    expect(await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({ driverId: who.ana.driverId });
  });

  it("repite las guardas: documento vencido, taller y choque de agenda", async () => {
    const trip = await tripInRoute();
    const doc = await db.complianceDocument.create({
      data: { tenantId: tenant.id, entityType: "CONDUCTOR", entityId: who.beto.code, documentType: "LICENCIA", name: "Licencia", status: "VIGENTE", blocksDispatch: true, expiresAt: new Date(Date.now() - 72 * HOUR) },
    });
    expect(await change(trip.id)).toMatchObject({ status: "error", message: expect.stringContaining("Licencia") });
    await db.complianceDocument.delete({ where: { id: doc.id } });

    await db.vehicle.update({ where: { id: vehicle.v2 }, data: { status: "OUT_OF_SERVICE" } });
    expect(await change(trip.id, { vehicleId: vehicle.v2 })).toMatchObject({ status: "error", message: expect.stringContaining("No disponible: vehículo V2") });
    await db.vehicle.update({ where: { id: vehicle.v2 }, data: { status: "AVAILABLE" } });

    // Beto lleva otro viaje en curso: no puede tomar este.
    const busy = await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "OCUPADO",
        origin: "A", destination: "B", scheduledAt: new Date(Date.now() - 20 * HOUR), status: "IN_TRANSIT", driverId: who.beto.driverId,
      },
    });
    expect(await change(trip.id)).toMatchObject({ status: "error", message: expect.stringContaining("Conflicto de agenda") });
    await db.trip.delete({ where: { id: busy.id } });
    expect(await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({ driverId: who.ana.driverId });
  });

  it("no toca viajes ni recursos de otra empresa", async () => {
    const trip = await tripInRoute();
    expect(await change(trip.id, { driverId: foreignDriver })).toMatchObject({ status: "error", message: expect.stringContaining("no encontrado en esta empresa") });
    const foreignTrip = await db.trip.create({
      data: {
        tenantId: other.id, customerAccountId: (await createBasics(db, other.id)).customerId, serviceTypeId: (await db.serviceType.findFirstOrThrow({ where: { tenantId: other.id } })).id,
        reference: "AJENO", origin: "A", destination: "B", scheduledAt: new Date(), status: "IN_TRANSIT",
      },
    });
    expect(await change(foreignTrip.id)).toMatchObject({ status: "error", message: "El viaje no existe o no pertenece a esta empresa." });
    expect(await db.tripEvent.count({ where: { tripId: foreignTrip.id } })).toBe(0);
  });
});

describe("cola sin conexión", () => {
  const command = (tripId: string, nextStatus: "ARRIVED_AT_DESTINATION" | "DELIVERY_IN_PROGRESS", key = randomUUID()): OfflineCommand => ({
    schemaVersion: 1, idempotencyKey: key, clientQueuedAt: new Date().toISOString(), localSequence: 1,
    payload: { actionType: "trip.transition", tripId, nextStatus },
  });
  const ctx = (key: "ana" | "beto") => ({ userId: who[key].userId, userName: key, tenantId: tenant.id, tenantSlug: tenant.slug, driverId: who[key].driverId, role: "DRIVER" as const });

  it("lo ya aplicado no se duplica, lo pendiente del anterior se rechaza y el nuevo sigue desde donde va", async () => {
    const trip = await tripInRoute();
    const applied = command(trip.id, "ARRIVED_AT_DESTINATION");
    expect((await processOfflineBatch(ctx("ana"), [applied]))[0]).toMatchObject({ status: "ACCEPTED" });
    expect(await change(trip.id)).toMatchObject({ status: "success" });

    const [resent, pending] = await processOfflineBatch(ctx("ana"), [applied, { ...command(trip.id, "DELIVERY_IN_PROGRESS"), localSequence: 2 }]);
    expect(resent).toMatchObject({ status: "DUPLICATE" });
    expect(pending).toMatchObject({ status: "REJECTED", errorCode: "ASSIGNMENT_CHANGED" });
    expect((await processOfflineBatch(ctx("beto"), [command(trip.id, "DELIVERY_IN_PROGRESS")]))[0]).toMatchObject({ status: "ACCEPTED" });
    expect(await db.tripEvent.count({ where: { tripId: trip.id, toStatus: "DELIVERY_IN_PROGRESS", fromStatus: "ARRIVED_AT_DESTINATION" } })).toBe(1);
  });
});

describe("incidentes del conductor anterior", () => {
  const incident = (tripId: string, queuedAt: number, key = randomUUID()): OfflineCommand => ({
    schemaVersion: 1, idempotencyKey: key, clientQueuedAt: new Date(queuedAt).toISOString(), localSequence: 1,
    payload: { actionType: "trip.incident", tripId, category: "Retraso", internalDescription: "Llanta pinchada", customerMessage: "Vamos con retraso" },
  });
  /** Lo que arma la ruta de sincronización: hora del teléfono al enviar y de llegada. */
  const ctx = (key: "ana" | "carla", sent = true) => ({
    userId: who[key].userId, userName: key, tenantId: tenant.id, tenantSlug: tenant.slug, driverId: who[key].driverId, role: "DRIVER" as const,
    clock: { sentAt: sent ? new Date().toISOString() : undefined, receivedAt: new Date() },
  });
  it("entra el registrado antes del cambio: marcado, interno, avisa a operaciones, sin mover el viaje y sin datos suyos", async () => {
    const trip = await tripInRoute();
    const queued = incident(trip.id, Date.now() - HOUR);
    expect(await change(trip.id)).toMatchObject({ status: "success" });
    const { sendLocalNotification } = await import("@/lib/providers/notifications");
    vi.mocked(sendLocalNotification).mockClear();
    const events = await db.tripEvent.count({ where: { tripId: trip.id } });

    const [first] = await processOfflineBatch(ctx("ana"), [queued]);
    expect(first).toMatchObject({ status: "ACCEPTED" });
    expect(first).not.toHaveProperty("currentServerState", "IN_TRANSIT");
    const row = await db.incident.findFirstOrThrow({ where: { tripId: trip.id } });
    expect(row).toMatchObject({
      tenantId: tenant.id, visibleToCustomer: false, status: "OPEN",
      internalDescription: "[Subido tras el cambio] Llanta pinchada", customerMessage: "Vamos con retraso",
    });
    // Dos avisos, ambos a operaciones (la incidencia y su mensaje por revisar, ADR-077): nada para el cliente y sin su
    // mensaje dentro.
    const operations = { tenantId: tenant.id, customerAccountId: trip.customerAccountId, channel: "PORTAL", recipient: "operations" };
    expect(vi.mocked(sendLocalNotification).mock.calls).toEqual([
      [{ ...operations, subject: `Incidencia ${trip.reference}`, body: "El conductor anterior reportó una incidencia, subida tras el cambio: Retraso." }],
      [{ ...operations, subject: `Mensaje para el cliente por revisar ${trip.reference}`, body: expect.not.stringContaining("Vamos con retraso") }],
    ]);
    expect(await db.tripEvent.count({ where: { tripId: trip.id } })).toBe(events);
    expect(await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).toMatchObject({ status: "IN_TRANSIT", driverId: who.beto.driverId });

    expect((await processOfflineBatch(ctx("ana"), [queued]))[0]).toMatchObject({ status: "DUPLICATE" });
    expect(await db.incident.count({ where: { tripId: trip.id } })).toBe(1);
    expect(sendLocalNotification).toHaveBeenCalledTimes(2);
  });

  it("rechaza el posterior, el que no trae hora de envío, el de quien no lo llevó y el de una entrega aprobada", async () => {
    const trip = await tripInRoute();
    expect(await change(trip.id)).toMatchObject({ status: "success" });
    await db.tripAssignment.updateMany({ where: { tripId: trip.id, active: true }, data: { createdAt: new Date(Date.now() - HOUR) } });
    const refused = { status: "REJECTED", errorCode: "ASSIGNMENT_CHANGED" };
    const { sendLocalNotification } = await import("@/lib/providers/notifications");
    vi.mocked(sendLocalNotification).mockClear();

    expect((await processOfflineBatch(ctx("ana"), [incident(trip.id, Date.now() - HOUR / 6)]))[0]).toMatchObject(refused);
    expect((await processOfflineBatch(ctx("ana", false), [incident(trip.id, Date.now() - 2 * HOUR)]))[0]).toMatchObject(refused);
    expect((await processOfflineBatch(ctx("carla"), [incident(trip.id, Date.now() - 2 * HOUR)]))[0]).toMatchObject(refused);
    await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: trip.id, receiverName: "R", signatureSvg: "x", status: "APPROVED" } });
    expect((await processOfflineBatch(ctx("ana"), [incident(trip.id, Date.now() - 2 * HOUR)]))[0]).toMatchObject(refused);
    expect(await db.incident.count({ where: { tripId: trip.id } })).toBe(0);
    expect(sendLocalNotification).not.toHaveBeenCalled();
  });
});

describe("fotos del conductor anterior", () => {
  const upload = async (tripId: string, key: "ana" | "carla", times: { capturedAt?: number; deviceNow?: number } = {}) => {
    session.api = { ok: true, user: { id: who[key].userId }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "DRIVER" } };
    const body = form({ idempotencyKey: randomUUID(), tripId });
    if (times.capturedAt !== undefined) body.set("capturedAt", String(times.capturedAt));
    if (times.deviceNow !== undefined) body.set("deviceNow", String(times.deviceNow));
    body.set("file", new File(["x"], "foto.jpg", { type: "image/jpeg" }));
    const response = await POST(new Request("http://localhost/api", { method: "POST", body }), { params: Promise.resolve({ tenantSlug: tenant.slug }) });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const before = () => ({ capturedAt: Date.now() - HOUR, deviceNow: Date.now() });

  it("entra la tomada antes del cambio, sin datos del viaje, marcada y ligada a la revisión en curso", async () => {
    const trip = await tripInRoute("DELIVERY_IN_PROGRESS");
    const early = before();
    expect(await change(trip.id)).toMatchObject({ status: "success" });

    const accepted = await upload(trip.id, "ana", { ...early, deviceNow: Date.now() });
    expect(accepted.status).toBe(200);
    expect(Object.keys(accepted.body).sort()).toEqual(["fileAttachmentId", "fileStatus", "receipt"]);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "evidence.late_upload", entityId: trip.id } })).toBe(1);

    // Sin prueba todavía: se liga al enviarla el conductor actual.
    const proof = await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: trip.id, receiverName: "R", signatureSvg: "x" } });
    await linkPreviousDriverEvidence(tenant.id, trip.id, proof.id);
    expect(await db.document.count({ where: { tripId: trip.id, proofId: proof.id, uploadedById: who.ana.userId, visibility: "INTERNAL" } })).toBe(1);

    // Con la prueba ya enviada entra directamente en esa revisión.
    expect((await upload(trip.id, "ana", { capturedAt: early.capturedAt, deviceNow: Date.now() })).status).toBe(200);
    expect(await db.document.count({ where: { tripId: trip.id, proofId: proof.id } })).toBe(2);
  });

  it("rechaza la posterior, la que no trae horas, la tardía y la de una entrega aprobada", async () => {
    const trip = await tripInRoute();
    const early = { capturedAt: Date.now() - 2 * HOUR, deviceNow: Date.now() };
    expect(await change(trip.id)).toMatchObject({ status: "success" });

    // El cambio fue hace una hora; la foto, hace diez minutos.
    await db.tripAssignment.updateMany({ where: { tripId: trip.id, active: true }, data: { createdAt: new Date(Date.now() - HOUR) } });
    for (const times of [{ capturedAt: Date.now() - HOUR / 6, deviceNow: Date.now() }, {}]) {
      expect(await upload(trip.id, "ana", times)).toMatchObject({ status: 400, body: { error: "UPLOAD_REJECTED" } });
    }
    await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId: trip.id, receiverName: "R", signatureSvg: "x", status: "APPROVED" } });
    expect(await upload(trip.id, "ana", { ...early, deviceNow: Date.now() })).toMatchObject({ status: 400, body: { message: expect.stringContaining("ya se cerró") } });
    await db.proofOfDelivery.delete({ where: { tripId: trip.id } });

    await db.tripAssignment.updateMany({ where: { tripId: trip.id, active: true }, data: { createdAt: new Date(Date.now() - 73 * HOUR) } });
    await db.tripAssignment.updateMany({ where: { tripId: trip.id, active: false }, data: { createdAt: new Date(Date.now() - 80 * HOUR) } });
    await db.tripEvent.updateMany({ where: { tripId: trip.id, toStatus: "EN_ROUTE_TO_ORIGIN" }, data: { createdAt: new Date(Date.now() - 79 * HOUR) } });
    expect(await upload(trip.id, "ana", { capturedAt: Date.now() - 75 * HOUR, deviceNow: Date.now() })).toMatchObject({ status: 400, body: { message: expect.stringContaining("72 horas") } });
    expect(await db.fileAttachment.count({ where: { tripId: trip.id } })).toBe(0);
  });

  it("quien no llevó el viaje, o lo perdió antes de salir, recibe lo mismo que con un viaje ajeno", async () => {
    const trip = await tripInRoute();
    expect(await change(trip.id)).toMatchObject({ status: "success" });
    expect(await upload(trip.id, "carla", before())).toMatchObject({ status: 404, body: { error: "TRIP_NOT_FOUND" } });

    const early = await tripInRoute("ASSIGNED");
    await db.tripAssignment.create({ data: { tenantId: tenant.id, tripId: early.id, vehicleId: vehicle.v1, driverId: who.beto.driverId, scheduledAt: early.scheduledAt } });
    await db.trip.update({ where: { id: early.id }, data: { driverId: who.beto.driverId } });
    expect(await upload(early.id, "ana", before())).toMatchObject({ status: 404 });
  });
});
