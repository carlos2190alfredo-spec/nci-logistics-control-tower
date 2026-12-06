import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import sharp from "sharp";
import { DeleteObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-054 de punta a punta en el servidor de Next: una foto subida por la API del conductor se guarda RECONSTRUIDA
 * (sin EXIF ni bytes pegados) y una imagen que no se puede decodificar se rechaza con un mensaje claro. Prueba además
 * que sharp carga dentro del bundle de Next (no solo en Node/Vitest).
 */

config({ path: ".env.local" });

const db = new PrismaClient();
const s3 = new S3Client({
  endpoint: process.env.MINIO_ENDPOINT ?? "http://localhost:9000",
  region: "us-east-1",
  credentials: {
    accessKeyId: process.env.MINIO_ACCESS_KEY ?? "nci_minio",
    secretAccessKey: process.env.MINIO_SECRET_KEY ?? "nci_minio_password",
  },
  forcePathStyle: true,
});
const BUCKET = process.env.MINIO_BUCKET ?? "nci-logistics-local";
const SECRET = "GPS-SECRETO-9.0012N-79.5W";
const PAYLOAD = "<?php system($_GET['c']); ?>EVIL-PAYLOAD";

let tenant: ThrowawayTenant;
let driverUser: { email: string; password: string };
let tripId: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db, { planCode: "PROFESSIONAL" });
  driverUser = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  const userId = (await db.user.findUniqueOrThrow({ where: { email: driverUser.email } })).id;
  const driver = await db.driver.create({
    data: { tenantId: tenant.id, userId, code: "CDR-1", name: "Conductor CDR", license: "LIC-CDR" },
  });
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-CDR", name: `Cliente CDR ${tenant.stamp}` } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id } });
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: serviceType.id, driverId: driver.id,
      reference: `CDR-${tenant.stamp}`, status: "IN_TRANSIT", origin: "Colón", destination: "Balboa", scheduledAt: new Date(),
    },
  });
  tripId = trip.id;
});

test.afterAll(async () => {
  if (tenant) {
    const files = await db.fileAttachment.findMany({ where: { tenantId: tenant.id }, select: { objectKey: true, quarantineKey: true } });
    for (const key of files.flatMap((file) => [file.objectKey, file.quarantineKey]).filter(Boolean) as string[]) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key })).catch(() => undefined);
    }
    await db.attachmentReceipt.deleteMany({ where: { tenantId: tenant.id } });
    await db.document.deleteMany({ where: { tenantId: tenant.id } });
    await db.fileAttachment.deleteMany({ where: { tenantId: tenant.id } });
    await destroyThrowawayTenant(db, tenant);
  }
  await db.$disconnect();
});

async function postAttachment(
  page: import("@playwright/test").Page,
  request: import("@playwright/test").APIRequestContext,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const cookies = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  return request.post(`/api/t/${tenant.slug}/driver/attachment`, {
    headers: { Origin: "http://localhost:3000", Cookie: cookies },
    multipart: { idempotencyKey: `cdr-${Date.now()}-${Math.random()}`, tripId, file },
  });
}

test("IMAGE-CDR-001 la foto se guarda reconstruida: sin EXIF ni bytes pegados", async ({ page, request }) => {
  const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#225588" } })
    .jpeg()
    .withExif({ IFD0: { ImageDescription: SECRET } })
    .toBuffer();
  const original = Buffer.concat([jpeg, Buffer.from(PAYLOAD, "latin1")]);
  expect(original.includes(SECRET)).toBe(true);

  await login(page, driverUser.email, driverUser.password);
  const response = await postAttachment(page, request, { name: "evidencia.jpg", mimeType: "image/jpeg", buffer: original });
  expect(response.status()).toBe(200);
  const body = await response.json();
  // ClamAV local está activo: el camino normal (antivirus) sigue mandando; lo que escanea ya es la versión reconstruida.
  expect(body).toMatchObject({ receipt: "ACCEPTED", fileStatus: "AVAILABLE" });

  const row = await db.fileAttachment.findUniqueOrThrow({ where: { id: body.fileAttachmentId } });
  expect(row.status).toBe("AVAILABLE");
  const stored = Buffer.from(
    await (await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: row.objectKey! }))).Body!.transformToByteArray(),
  );
  expect(stored.includes(SECRET)).toBe(false);
  expect(stored.includes(Buffer.from("EVIL-PAYLOAD"))).toBe(false);
  const meta = await sharp(stored).metadata();
  expect(meta.format).toBe("jpeg");
  expect(meta.exif).toBeUndefined();
  expect({ width: meta.width, height: meta.height }).toEqual({ width: 64, height: 48 });
  expect(row.sizeBytes).toBe(stored.length);
});

test("IMAGE-CDR-002 una imagen dañada se rechaza con un mensaje claro y no se guarda", async ({ page, request }) => {
  const before = await db.fileAttachment.count({ where: { tenantId: tenant.id } });
  const garbage = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4096, 0x41)]);

  await login(page, driverUser.email, driverUser.password);
  const response = await postAttachment(page, request, { name: "rota.jpg", mimeType: "image/jpeg", buffer: garbage });
  expect(response.status()).toBe(400);
  const body = await response.json();
  expect(body.error).toBe("UPLOAD_REJECTED");
  expect(body.message).toMatch(/dañada o no se pudo leer/);
  expect(await db.fileAttachment.count({ where: { tenantId: tenant.id } })).toBe(before);
});
