import { DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";
import type { AntivirusProvider } from "../../src/lib/server/antivirus";
import { rescanStuckFiles } from "../../src/lib/server/cron-maintenance";
import {
  CDR_RELEASE_DETAIL,
  FilePipelineError,
  processUploadThroughPipeline,
  quarantineUpload,
  scanFile,
} from "../../src/lib/server/file-pipeline";
import { CDR_RELEASE_ENV } from "../../src/lib/server/image-cdr";
import { getStorageBucket, getStorageClient } from "../../src/lib/server/storage";

/**
 * ADR-054 con base de datos y MinIO reales: liberación de imágenes reconstruidas cuando el antivirus no responde.
 * El antivirus se inyecta (caído o activo) y el interruptor se pasa como `env`, sin tocar `process.env`.
 */

const db = connectTestDb();
let tenant: TestTenant;
let tripId: string;
let customerId: string;
const objectKeys: string[] = [];

const ON = { [CDR_RELEASE_ENV]: "true" };
const OFF = {};
const PAYLOAD = Buffer.from("PK\u0003\u0004<?php system($_GET['c']); ?>EVIL-PAYLOAD", "latin1");

function avDown(): AntivirusProvider & { ping: ReturnType<typeof vi.fn>; scan: ReturnType<typeof vi.fn> } {
  return { ping: vi.fn(async () => false), scan: vi.fn(async () => ({ verdict: "CLEAN" as const, detail: "no debería llamarse" })) };
}
function avUp(): AntivirusProvider & { ping: ReturnType<typeof vi.fn>; scan: ReturnType<typeof vi.fn> } {
  return { ping: vi.fn(async () => true), scan: vi.fn(async () => ({ verdict: "CLEAN" as const, detail: "stream: OK" })) };
}

async function polyglotJpeg(): Promise<Buffer> {
  const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#aa3311" } }).jpeg().toBuffer();
  return Buffer.concat([jpeg, PAYLOAD]);
}

async function readObject(key: string): Promise<Buffer> {
  const response = await getStorageClient().send(new GetObjectCommand({ Bucket: getStorageBucket(), Key: key }));
  return Buffer.from(await response.Body!.transformToByteArray());
}

function key(label: string, ext: string) {
  const value = `tenants/${tenant.slug}/trips/ZZ-CDR/evidence/${Date.now()}-${Math.random().toString(36).slice(2)}-${label}.${ext}`;
  objectKeys.push(value, `quarantine/${value}`);
  return value;
}

function upload(buffer: Buffer, mimeType: string, label: string, ext: string) {
  return {
    tenantId: tenant.id,
    tripId,
    filename: `${label}.${ext}`,
    mimeType,
    buffer,
    targetKey: key(label, ext),
  };
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db);
  const basics = await createBasics(db, tenant.id);
  customerId = basics.customerId;
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "ZZ-CDR",
      status: "IN_TRANSIT", origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-12-01T17:00:00Z"),
    },
  });
  tripId = trip.id;
});

afterAll(async () => {
  for (const objectKey of objectKeys) {
    await getStorageClient().send(new DeleteObjectCommand({ Bucket: getStorageBucket(), Key: objectKey })).catch(() => undefined);
  }
  await db.document.deleteMany({ where: { tenantId: tenant.id } });
  await db.fileAttachment.deleteMany({ where: { tenantId: tenant.id } });
  await destroyTestTenant(db, tenant.id);
  await db.$disconnect();
});

describe("liberación por reconstrucción (ADR-054)", () => {
  it("con el interruptor APAGADO todo sigue fail closed: la imagen queda PENDING_SCAN", async () => {
    const av = avDown();
    const result = await processUploadThroughPipeline(upload(await polyglotJpeg(), "image/jpeg", "off", "jpg"), { antivirus: av, env: OFF });
    expect(result).toMatchObject({ verdict: "PENDING", objectKey: null });
    const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: result.fileAttachmentId }, include: { scanEvents: true } });
    expect(row.status).toBe("PENDING_SCAN");
    expect(row.scanEvents).toHaveLength(0);
  });

  it("un valor distinto de «true» (p. ej. «1») no enciende el interruptor", async () => {
    const result = await processUploadThroughPipeline(upload(await polyglotJpeg(), "image/jpeg", "one", "jpg"), {
      antivirus: avDown(),
      env: { [CDR_RELEASE_ENV]: "1" },
    });
    expect(result.verdict).toBe("PENDING");
  });

  it("con el interruptor ENCENDIDO y sin antivirus, la imagen se publica reconstruida (sin los bytes pegados)", async () => {
    const av = avDown();
    // Simula un archivo que llegó a cuarentena sin reconstruir (subido antes de este cambio): el pipeline no confía
    // en la reconstrucción de la subida y vuelve a reconstruir al liberar.
    const result = await processUploadThroughPipeline(upload(await polyglotJpeg(), "image/jpeg", "on", "jpg"), { antivirus: av, env: ON });
    expect(result.verdict).toBe("CLEAN");
    expect(result.objectKey).not.toBeNull();
    expect(av.scan).not.toHaveBeenCalled();

    const published = await readObject(result.objectKey!);
    expect(published.includes(Buffer.from("EVIL-PAYLOAD"))).toBe(false);
    expect((await sharp(published).metadata()).format).toBe("jpeg");

    const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: result.fileAttachmentId }, include: { scanEvents: true } });
    expect(row.status).toBe("AVAILABLE");
    expect(row.scanVerdict).toBe("CLEAN");
    expect(row.scanDetail).toBe(CDR_RELEASE_DETAIL);
    expect(row.sizeBytes).toBe(published.length);
    expect(row.scanEvents).toHaveLength(1);
    expect(row.scanEvents[0]).toMatchObject({ verdict: "CLEAN", detail: CDR_RELEASE_DETAIL });
    expect(row.scanEvents[0].engineVersion).toMatch(/^sharp-/);
  });

  it("un PDF nunca se libera sin antivirus, aunque el interruptor esté encendido", async () => {
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    const result = await processUploadThroughPipeline(upload(pdf, "application/pdf", "acta", "pdf"), { antivirus: avDown(), env: ON });
    expect(result).toMatchObject({ verdict: "PENDING", objectKey: null });
    const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: result.fileAttachmentId } });
    expect(row.status).toBe("PENDING_SCAN");
  });

  it("una imagen que no se puede decodificar no se libera: vuelve a PENDING_SCAN", async () => {
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 0x41)]);
    const { fileAttachmentId } = await quarantineUpload(upload(garbage, "image/jpeg", "rota", "jpg"));
    await expect(scanFile(fileAttachmentId, { antivirus: avDown(), env: ON })).rejects.toMatchObject({ code: "CDR_FAILED" });
    const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: fileAttachmentId }, include: { scanEvents: true } });
    expect(row.status).toBe("PENDING_SCAN");
    expect(row.objectKey).toBeNull();
    expect(row.scanEvents).toHaveLength(0);
  });

  it("si la liberación falla durante la subida, la subida responde PENDIENTE (no un error 500)", async () => {
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 0x42)]);
    const result = await processUploadThroughPipeline(upload(garbage, "image/jpeg", "rota-subida", "jpg"), { antivirus: avDown(), env: ON });
    expect(result).toMatchObject({ verdict: "PENDING", objectKey: null });
    expect((await db.fileAttachment.findUniqueOrThrow({ where: { id: result.fileAttachmentId } })).status).toBe("PENDING_SCAN");
  });

  it("devuelve el tamaño del objeto publicado (el de la segunda reconstrucción)", async () => {
    const result = await processUploadThroughPipeline(upload(await polyglotJpeg(), "image/jpeg", "size", "jpg"), { antivirus: avDown(), env: ON });
    expect(result.sizeBytes).toBe((await readObject(result.objectKey!)).length);
  });

  it("dos procesos a la vez: solo uno toma el archivo; el otro se retira sin pisarlo", async () => {
    const { fileAttachmentId } = await quarantineUpload(upload(await polyglotJpeg(), "image/jpeg", "carrera", "jpg"));
    const outcomes = await Promise.allSettled([
      scanFile(fileAttachmentId, { antivirus: avDown(), env: ON }),
      scanFile(fileAttachmentId, { antivirus: avDown(), env: ON }),
    ]);
    const fulfilled = outcomes.filter((outcome) => outcome.status === "fulfilled");
    const rejected = outcomes.filter((outcome) => outcome.status === "rejected") as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: "INVALID_STATE" });
    const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: fileAttachmentId }, include: { scanEvents: true } });
    expect(row.status).toBe("CLEAN");
    expect(row.scanEvents).toHaveLength(1);
  });

  it("con antivirus disponible manda el antivirus (la reconstrucción no lo reemplaza)", async () => {
    const av = avUp();
    const result = await processUploadThroughPipeline(upload(await polyglotJpeg(), "image/jpeg", "av", "jpg"), { antivirus: av, env: ON });
    expect(result.verdict).toBe("CLEAN");
    expect(av.scan).toHaveBeenCalledTimes(1);
    const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: result.fileAttachmentId } });
    expect(row.scanDetail).toBe("stream: OK");
  });

  it("un archivo que no está en cuarentena no se libera por esta vía", async () => {
    const result = await processUploadThroughPipeline(upload(await polyglotJpeg(), "image/jpeg", "dup", "jpg"), { antivirus: avDown(), env: ON });
    await expect(scanFile(result.fileAttachmentId, { antivirus: avDown(), env: ON })).rejects.toBeInstanceOf(FilePipelineError);
  });
});

describe("reintento del cron con la liberación encendida", () => {
  // Fechas en un futuro lejano: la ventana del cron (más de 10 min y menos de 7 días) solo ve estos archivos y no
  // toca lo que haya en la base local de otras pruebas.
  const createdAt = new Date("2099-01-01T12:00:00Z");
  const now = new Date("2099-01-02T12:00:00Z");

  async function stuck(buffer: Buffer, mimeType: string, label: string, ext: string, when = createdAt) {
    const { fileAttachmentId } = await quarantineUpload(upload(buffer, mimeType, label, ext));
    await db.fileAttachment.update({ where: { id: fileAttachmentId }, data: { status: "PENDING_SCAN", createdAt: when } });
    return fileAttachmentId;
  }

  it("las imágenes pasan delante de los PDF atascados y se publican con su documento; los PDF esperan", async () => {
    const pdf = Buffer.from("%PDF-1.7\n%%EOF\n");
    const pdfIds: string[] = [];
    // 26 PDF MÁS VIEJOS que la imagen: sin el orden por tipo llenarían el lote de 25 y la imagen nunca avanzaría.
    for (let i = 0; i < 26; i += 1) {
      pdfIds.push(await stuck(pdf, "application/pdf", `pdf-${i}`, "pdf", new Date(createdAt.getTime() - (30 - i) * 60_000)));
    }
    const imageId = await stuck(await polyglotJpeg(), "image/jpeg", "cron-foto", "jpg");

    const av = avDown();
    const summary = await rescanStuckFiles(now, 60_000, { antivirus: av, env: ON });

    const image = await db.fileAttachment.findUniqueOrThrow({ where: { id: imageId } });
    expect(image.status).toBe("AVAILABLE");
    const document = await db.document.findFirst({ where: { tenantId: tenant.id, objectKey: image.objectKey! } });
    expect(document).toMatchObject({ tripId, customerAccountId: customerId, visibility: "INTERNAL" });
    expect((await readObject(image.objectKey!)).includes(Buffer.from("EVIL-PAYLOAD"))).toBe(false);

    const pdfStatuses = await db.fileAttachment.findMany({ where: { id: { in: pdfIds } }, select: { status: true } });
    expect(new Set(pdfStatuses.map((row) => row.status))).toEqual(new Set(["PENDING_SCAN"]));
    expect(summary.promoted).toBe(1);
    // Un solo ping por corrida (memorizado): sin él, cada imagen haría el suyo (hasta 5 s cada uno).
    expect(av.ping).toHaveBeenCalledTimes(1);
    expect(av.scan).not.toHaveBeenCalled();

    await db.document.deleteMany({ where: { tenantId: tenant.id } });
    await db.fileAttachment.updateMany({ where: { id: { in: pdfIds } }, data: { status: "REJECTED" } });
  });

  it("una imagen que no se puede liberar cuenta como fallida y el lote sigue con las demás", async () => {
    const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 0x43)]);
    const brokenId = await stuck(garbage, "image/jpeg", "cron-rota", "jpg", new Date(createdAt.getTime() - 60_000));
    const goodId = await stuck(await polyglotJpeg(), "image/jpeg", "cron-buena", "jpg");

    const summary = await rescanStuckFiles(now, 60_000, { antivirus: avDown(), env: ON });

    expect(summary).toMatchObject({ failed: 1, promoted: 1 });
    expect((await db.fileAttachment.findUniqueOrThrow({ where: { id: brokenId } })).status).toBe("PENDING_SCAN");
    expect((await db.fileAttachment.findUniqueOrThrow({ where: { id: goodId } })).status).toBe("AVAILABLE");
    await db.document.deleteMany({ where: { tenantId: tenant.id } });
    await db.fileAttachment.update({ where: { id: brokenId }, data: { status: "REJECTED" } });
  });

  it("con el interruptor apagado el cron corta el lote al primer fallo del antivirus (como antes)", async () => {
    const imageId = await stuck(await polyglotJpeg(), "image/jpeg", "cron-off", "jpg");
    const av = avDown();
    const summary = await rescanStuckFiles(now, 60_000, { antivirus: av, env: OFF });
    expect(summary.promoted).toBe(0);
    expect(av.ping).toHaveBeenCalledTimes(1);
    expect((await db.fileAttachment.findUniqueOrThrow({ where: { id: imageId } })).status).toBe("PENDING_SCAN");
  });
});
