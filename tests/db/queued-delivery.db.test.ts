import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * La entrega que el teléfono guardó sin señal (ADR-093) contra la base y el circuito de archivos reales: reintentos,
 * cortes a mitad, rechazos y dos envíos a la vez. Los «cortes» se provocan haciendo fallar una vez una pieza del medio.
 */
const failures = vi.hoisted(() => ({ upload: 0, link: 0, audit: 0 }));
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
vi.mock("@/lib/server/file-pipeline", async (original) => {
  const real = await original<typeof import("@/lib/server/file-pipeline")>();
  return {
    ...real,
    // Corta DESPUÉS de publicar el archivo y antes de crear el documento.
    processUploadThroughPipeline: async (...args: Parameters<typeof real.processUploadThroughPipeline>) => {
      const result = await real.processUploadThroughPipeline(...args);
      if (failures.upload > 0) {
        failures.upload--;
        throw new Error("corte tras subir");
      }
      return result;
    },
  };
});
vi.mock("@/lib/server/late-evidence", async (original) => {
  const real = await original<typeof import("@/lib/server/late-evidence")>();
  return {
    ...real,
    linkPreviousDriverEvidence: async (...args: Parameters<typeof real.linkPreviousDriverEvidence>) => {
      if (failures.link > 0) {
        failures.link--;
        throw new Error("corte antes de mover el viaje");
      }
      return real.linkPreviousDriverEvidence(...args);
    },
  };
});
vi.mock("@/lib/server/audit", async (original) => {
  const real = await original<typeof import("@/lib/server/audit")>();
  return {
    ...real,
    audit: async (...args: Parameters<typeof real.audit>) => {
      if (args[0].action === "proof.submit" && failures.audit > 0) {
        failures.audit--;
        throw new Error("corte dentro de la transacción final");
      }
      return real.audit(...args);
    },
  };
});

import type { TripStatus } from "@/generated/prisma";
import { DELIVERY_CLAIM_STALE_MS, processQueuedDelivery, type QueuedDeliveryRequest } from "@/lib/server/delivery-sync";
import type { DeliveryContext } from "@/lib/server/proof-submission";
import { POST } from "@/app/api/t/[tenantSlug]/driver/delivery/route";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let member: Member;
let driverId: string;
let otherDriverId: string;
let vehicleId: string;
let ctx: DeliveryContext;
let signature: string;
let photo: Buffer;
const users: string[] = [];
let n = 0;

async function trip(status: TripStatus = "DELIVERY_IN_PROGRESS") {
  n += 1;
  return db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: `ENT-${n}`,
      origin: "A", destination: "B", scheduledAt: new Date("2027-05-01T12:00:00Z"), status, driverId, vehicleId,
    },
  });
}

const request = (tripId: string, patch: Partial<QueuedDeliveryRequest> = {}): QueuedDeliveryRequest => ({
  idempotencyKey: randomUUID(),
  tripId,
  receiverName: "Ana Pérez",
  observation: "Sin novedad",
  signatureData: signature,
  evidenceFile: new File([new Uint8Array(photo)], "entrega.jpg", { type: "image/jpeg" }),
  availablePhotoIds: [],
  capturedAt: Date.now(),
  deviceNow: Date.now(),
  ...patch,
});

const counts = async (tripId: string) => ({
  proofs: await db.proofOfDelivery.count({ where: { tripId } }),
  documents: await db.document.count({ where: { tripId } }),
  files: await db.fileAttachment.count({ where: { tripId } }),
  events: await db.tripEvent.count({ where: { tripId, toStatus: "EVIDENCE_SUBMITTED" } }),
});
const ONE = { proofs: 1, documents: 1, files: 1, events: 1 };
const NOTHING = { proofs: 0, documents: 0, files: 0, events: 0 };
const statusOf = async (id: string) => (await db.trip.findUniqueOrThrow({ where: { id } })).status;
const receipt = (key: string) => db.offlineCommandReceipt.findFirstOrThrow({ where: { tenantId: tenant.id, idempotencyKey: key } });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  member = await createMember(db, tenant.id, "DRIVER");
  users.push(member.userId);
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: member.userId, code: "C-ENT", name: "Conductor", license: "L" } })).id;
  otherDriverId = (await db.driver.create({ data: { tenantId: tenant.id, code: "C-OTRO", name: "Otro", license: "L" } })).id;
  vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "V-ENT", plate: "ENT-1", type: "CABEZAL" } })).id;
  ctx = { tenant: { id: tenant.id, slug: tenant.slug }, userId: member.userId, role: "DRIVER" };

  const ink = '<svg width="360" height="120"><path d="M20 70 L120 30 L200 95 L330 40" stroke="black" stroke-width="5" fill="none"/></svg>';
  const png = await sharp({ create: { width: 360, height: 120, channels: 3, background: "#ffffff" } })
    .composite([{ input: Buffer.from(ink) }])
    .png()
    .toBuffer();
  signature = `data:image/png;base64,${png.toString("base64")}`;
  photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3366aa" } }).jpeg().toBuffer();
});

beforeEach(() => {
  failures.upload = 0;
  failures.link = 0;
  failures.audit = 0;
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("entrega guardada sin señal (ADR-093)", () => {
  it("se registra como con señal, con la hora en que se firmó, y repetirla no hace nada", async () => {
    const current = await trip();
    const now = Date.now();
    const sent = request(current.id, { capturedAt: now - 3 * 60 * 60_000, deviceNow: now });
    const receivedAt = new Date();

    expect(await processQueuedDelivery(ctx, sent, receivedAt)).toEqual({ status: "ACCEPTED" });
    expect(await statusOf(current.id)).toBe("EVIDENCE_SUBMITTED");
    expect(await counts(current.id)).toEqual(ONE);
    const proof = await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId: current.id } });
    expect(proof).toMatchObject({ receiverName: "Ana Pérez", observation: "Sin novedad", status: "SUBMITTED" });
    expect(Math.abs(proof.deliveredAt.getTime() - (receivedAt.getTime() - 3 * 60 * 60_000))).toBeLessThan(5_000);
    const document = await db.document.findFirstOrThrow({ where: { tripId: current.id } });
    expect(document).toMatchObject({ proofId: proof.id, visibility: "INTERNAL" });
    // Pasó por cuarentena y análisis como cualquier archivo.
    expect(await db.fileAttachment.findFirstOrThrow({ where: { tripId: current.id } })).toMatchObject({ status: "AVAILABLE", scanVerdict: "CLEAN" });
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "proof.submit", entityId: proof.id } })).toBe(1);
    expect(await receipt(sent.idempotencyKey)).toMatchObject({ status: "ACCEPTED", resultEntityId: proof.id, actionType: "trip.delivery" });

    expect(await processQueuedDelivery(ctx, sent)).toEqual({ status: "DUPLICATE" });
    expect(await counts(current.id)).toEqual(ONE);
  });

  it("dos envíos a la vez de la misma entrega la registran una sola vez", async () => {
    const current = await trip();
    const sent = request(current.id);
    const results = await Promise.all([processQueuedDelivery(ctx, sent), processQueuedDelivery(ctx, sent)]);
    expect(results.filter((result) => result.status === "ACCEPTED")).toHaveLength(1);
    expect(["BUSY", "DUPLICATE"]).toContain(results.find((result) => result.status !== "ACCEPTED")?.status);
    expect(await counts(current.id)).toEqual(ONE);
  });

  it("dos capturas distintas del mismo viaje a la vez: entra una y la otra no la pisa", async () => {
    const current = await trip();
    const first = request(current.id);
    const second = request(current.id, { receiverName: "Luis Mora" });
    const results = await Promise.all([processQueuedDelivery(ctx, first), processQueuedDelivery(ctx, second)]);
    const accepted = results.findIndex((result) => result.status === "ACCEPTED");
    expect(accepted).toBeGreaterThanOrEqual(0);
    expect(results.filter((result) => result.status === "ACCEPTED")).toHaveLength(1);
    // La que esperaba se vuelve a enviar y se rechaza con su motivo.
    const loser = accepted === 0 ? second : first;
    expect(await processQueuedDelivery(ctx, loser)).toMatchObject({ status: "REJECTED", code: "ALREADY_SUBMITTED" });
    expect(await counts(current.id)).toEqual(ONE);
    const proof = await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId: current.id } });
    expect(proof.receiverName).toBe(accepted === 0 ? "Ana Pérez" : "Luis Mora");
  });

  it.each([
    ["entre la subida del archivo y su documento", "upload"],
    ["antes de mover el viaje", "link"],
    ["dentro de la transacción final", "audit"],
  ] as const)("un corte %s se completa al reintentar, sin duplicar", async (_case, piece) => {
    const current = await trip();
    const sent = request(current.id);
    failures[piece] = 1;
    await expect(processQueuedDelivery(ctx, sent)).rejects.toThrow("corte");
    expect(await statusOf(current.id)).toBe("DELIVERY_IN_PROGRESS");
    expect(await receipt(sent.idempotencyKey)).toMatchObject({ status: "FAILED", errorCode: "DELIVERY_RETRY" });

    expect(await processQueuedDelivery(ctx, sent)).toEqual({ status: "ACCEPTED" });
    expect(await statusOf(current.id)).toBe("EVIDENCE_SUBMITTED");
    expect(await counts(current.id)).toEqual(ONE);
  });

  it("un envío que murió sin terminar frena a los demás solo un rato", async () => {
    const current = await trip();
    const sent = request(current.id);
    failures.link = 1;
    await expect(processQueuedDelivery(ctx, sent)).rejects.toThrow();
    // Como si el servidor se hubiera apagado sin liberar la reserva.
    await db.offlineCommandReceipt.update({ where: { id: (await receipt(sent.idempotencyKey)).id }, data: { errorCode: "DELIVERY_IN_PROGRESS", processedAt: new Date() } });
    expect(await processQueuedDelivery(ctx, sent)).toMatchObject({ status: "BUSY" });
    await db.offlineCommandReceipt.update({
      where: { id: (await receipt(sent.idempotencyKey)).id },
      data: { processedAt: new Date(Date.now() - DELIVERY_CLAIM_STALE_MS - 1_000) },
    });
    expect(await processQueuedDelivery(ctx, sent)).toEqual({ status: "ACCEPTED" });
    expect(await counts(current.id)).toEqual(ONE);
  });

  it.each([
    ["cancelado", { status: "CANCELLED" as const }, "TRIP_STATUS", "Cancelado"],
    ["reasignado", { driverId: "otro" }, "NOT_ASSIGNED", "no está asignado"],
  ])("un viaje %s la rechaza con su motivo y no guarda nada", async (_case, change, code, message) => {
    const current = await trip();
    await db.trip.update({ where: { id: current.id }, data: "driverId" in change ? { driverId: otherDriverId } : change });
    const sent = request(current.id);
    const result = await processQueuedDelivery(ctx, sent);
    expect(result).toMatchObject({ status: "REJECTED", code });
    expect(result.status === "REJECTED" && result.message).toContain(message);
    expect(await counts(current.id)).toEqual(NOTHING);
    expect(await receipt(sent.idempotencyKey)).toMatchObject({ status: "REJECTED", errorCode: code });
  });

  it("si la carga peligrosa frenó la salida, el rechazo lo dice", async () => {
    const current = await trip("LOADING_OR_PICKUP");
    await db.hazmatShipment.create({
      data: {
        tenantId: tenant.id, tripId: current.id, reference: "HZ-ENT", productName: "Diésel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
        driverCode: "C-ENT", vehicleCode: "V-ENT", status: "ELEGIBILIDAD_CALCULADA",
      },
    });
    const result = await processQueuedDelivery(ctx, request(current.id));
    expect(result).toMatchObject({ status: "REJECTED", code: "TRIP_STATUS" });
    expect(result.status === "REJECTED" && result.message).toContain("Carga peligrosa sin aprobar");
    expect(await counts(current.id)).toEqual(NOTHING);
  });

  it("no pisa una evidencia ya aprobada", async () => {
    const current = await trip();
    expect(await processQueuedDelivery(ctx, request(current.id))).toEqual({ status: "ACCEPTED" });
    await db.proofOfDelivery.update({ where: { tripId: current.id }, data: { status: "APPROVED" } });
    expect(await processQueuedDelivery(ctx, request(current.id, { receiverName: "Otra Persona" }))).toMatchObject({
      status: "REJECTED",
      code: "ALREADY_APPROVED",
    });
    expect((await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId: current.id } })).receiverName).toBe("Ana Pérez");
  });

  it("aplica las mismas validaciones que con señal", async () => {
    const current = await trip();
    const blank = await sharp({ create: { width: 360, height: 120, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const cases: [Partial<QueuedDeliveryRequest>, string][] = [
      [{ receiverName: "" }, "RECEIVER_NAME"],
      [{ signatureData: `data:image/png;base64,${blank.toString("base64")}` }, "SIGNATURE"],
      [{ evidenceFile: new File(["no es una imagen, solo texto de relleno largo"], "a.jpg", { type: "image/jpeg" }) }, "FILE_REJECTED"],
      [{ evidenceFile: null }, "NO_EVIDENCE"],
    ];
    for (const [patch, code] of cases) {
      expect(await processQueuedDelivery(ctx, request(current.id, patch))).toMatchObject({ status: "REJECTED", code });
    }
    expect(await counts(current.id)).toEqual(NOTHING);
    expect(await statusOf(current.id)).toBe("DELIVERY_IN_PROGRESS");
  });

  it("la misma clave con otros datos se rechaza y queda en la auditoría", async () => {
    const current = await trip();
    const sent = request(current.id);
    expect(await processQueuedDelivery(ctx, sent)).toEqual({ status: "ACCEPTED" });
    const before = await db.auditLog.count({ where: { tenantId: tenant.id, action: "offline.payload_tampered" } });
    expect(await processQueuedDelivery(ctx, { ...sent, receiverName: "Cambiado" })).toMatchObject({ status: "REJECTED", code: "PAYLOAD_TAMPERED" });
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "offline.payload_tampered" } })).toBe(before + 1);
    // El recibo aceptado no cambia.
    expect(await receipt(sent.idempotencyKey)).toMatchObject({ status: "ACCEPTED" });
    expect((await db.proofOfDelivery.findUniqueOrThrow({ where: { tripId: current.id } })).receiverName).toBe("Ana Pérez");
  });

  it("un viaje de otra empresa no existe para esta", async () => {
    const current = await trip();
    const outsider: DeliveryContext = { ...ctx, tenant: { id: other.id, slug: other.slug } };
    expect(await processQueuedDelivery(outsider, request(current.id))).toMatchObject({ status: "REJECTED", code: "TRIP_NOT_FOUND" });
    expect(await counts(current.id)).toEqual(NOTHING);
  });
});

describe("POST /driver/delivery", () => {
  const post = (slug: string, fields: Record<string, string | Blob>, headers: Record<string, string> = {}) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    return POST(
      new Request(`http://localhost:3000/api/t/${slug}/driver/delivery`, {
        method: "POST",
        headers: { origin: "http://localhost:3000", host: "localhost:3000", ...headers },
        body,
      }),
      { params: Promise.resolve({ tenantSlug: slug }) },
    );
  };
  const fields = (tripId: string) => ({
    idempotencyKey: randomUUID(),
    tripId,
    receiverName: "Ana Pérez",
    observation: "",
    signatureData: signature,
    evidenceFile: new File([new Uint8Array(photo)], "entrega.jpg", { type: "image/jpeg" }),
    capturedAt: String(Date.now()),
    deviceNow: String(Date.now()),
    capturedBy: member.userId,
  });

  it("exige origen propio, sesión, empresa propia y una clave válida; con todo eso registra la entrega", async () => {
    const current = await trip();
    actAs(member);
    expect((await post(tenant.slug, fields(current.id), { origin: "https://otro.example" })).status).toBe(403);
    expect((await post(other.slug, fields(current.id))).status).toBe(403);
    expect((await post(tenant.slug, { ...fields(current.id), idempotencyKey: "../../x" })).status).toBe(400);
    actAs({ userId: "", token: "" });
    expect((await post(tenant.slug, fields(current.id))).status).toBe(401);
    expect(await counts(current.id)).toEqual(NOTHING);

    actAs(member);
    const response = await post(tenant.slug, fields(current.id));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ACCEPTED" });
    expect(await counts(current.id)).toEqual(ONE);
  });

  it("no acepta la que capturó otra persona, ni una sin ese dato", async () => {
    const current = await trip();
    actAs(member);
    for (const capturedBy of [randomUUID(), ""]) {
      const response = await post(tenant.slug, { ...fields(current.id), capturedBy });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: "SESSION_MISMATCH" });
    }
    expect(await counts(current.id)).toEqual(NOTHING);
  });

  it("corta un envío demasiado grande aunque no declare su tamaño", async () => {
    const current = await trip();
    actAs(member);
    const huge = new File([new Uint8Array(4 * 1024 * 1024)], "entrega.jpg", { type: "image/jpeg" });
    const response = await post(tenant.slug, { ...fields(current.id), evidenceFile: huge });
    expect(response.status).toBe(413);
    expect(await counts(current.id)).toEqual(NOTHING);
  });

  it("quien no puede registrar evidencia no puede por esta vía", async () => {
    const current = await trip();
    const finance = await createMember(db, tenant.id, "FINANCE");
    users.push(finance.userId);
    actAs(finance);
    expect((await post(tenant.slug, fields(current.id))).status).toBe(403);
    expect(await counts(current.id)).toEqual(NOTHING);
  });
});
