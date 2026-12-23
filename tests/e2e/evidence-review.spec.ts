import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import sharp from "sharp";
import argon2 from "argon2";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";
import { pdfText } from "../../src/lib/server/pdf-text";

/** ADR-059: operaciones ve la evidencia antes de aprobarla; nadie más (rol u otra empresa) puede abrirla. */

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
const OBSERVATION = "Un sello llegó roto";
const PORTAL_PASSWORD = "PortalE2E!2026pass";

let tenant: ThrowawayTenant;
let other: ThrowawayTenant;
let driverUser: { email: string; password: string };
let dispatcher: { email: string; password: string };
let tripId: string;
let proofId: string;
let signature: string;
let portalEmail: string;
let strangerEmail: string;

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db, { planCode: "PROFESSIONAL" });
  // El segundo tenant se crea con otro sello de tiempo (slug y correos únicos).
  await new Promise((resolve) => setTimeout(resolve, 5));
  other = await createThrowawayTenant(db, { planCode: "PROFESSIONAL" });
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despacho");
  driverUser = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  const userId = (await db.user.findUniqueOrThrow({ where: { email: driverUser.email } })).id;
  const driver = await db.driver.create({ data: { tenantId: tenant.id, userId, code: "EV-1", name: "Conductor EV", license: "LIC-EV" } });
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-EV", name: `Cliente EV ${tenant.stamp}` } });
  const stranger = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-OT", name: `Otro cliente ${tenant.stamp}` } });
  const portalUser = async (label: string, customerAccountId: string) => {
    const user = await db.user.create({
      data: {
        name: `${label} E2E`, email: `${label}-${tenant.stamp}@e2e.local`, emailVerified: true,
        passwordHash: await argon2.hash(PORTAL_PASSWORD, { type: argon2.argon2id }),
      },
    });
    await db.customerMembership.create({ data: { tenantId: tenant.id, userId: user.id, customerAccountId, role: "CUSTOMER_ADMIN" } });
    return user.email;
  };
  portalEmail = await portalUser("portal", customer.id);
  strangerEmail = await portalUser("ajeno", stranger.id);
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id } });
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: serviceType.id, driverId: driver.id,
      reference: `EV-${tenant.stamp}`, status: "EVIDENCE_SUBMITTED", origin: "Colón", destination: "Balboa", scheduledAt: new Date(),
    },
  });
  tripId = trip.id;
  const stroke = await sharp({ create: { width: 300, height: 100, channels: 3, background: "#ffffff", noise: { type: "gaussian", mean: 128, sigma: 30 } } })
    .png()
    .toBuffer();
  signature = `data:image/png;base64,${stroke.toString("base64")}`;
  const proof = await db.proofOfDelivery.create({
    data: { tenantId: tenant.id, tripId, receiverName: "Ana Receptora", observation: OBSERVATION, signatureSvg: signature },
  });
  proofId = proof.id;
});

test.afterAll(async () => {
  for (const current of [tenant, other].filter(Boolean)) {
    const files = await db.fileAttachment.findMany({ where: { tenantId: current.id }, select: { objectKey: true, quarantineKey: true } });
    const documents = await db.document.findMany({ where: { tenantId: current.id }, select: { objectKey: true } });
    const keys = [...files.flatMap((file) => [file.objectKey, file.quarantineKey]), ...documents.map((d) => d.objectKey)];
    for (const key of keys.filter(Boolean) as string[]) {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key })).catch(() => undefined);
    }
    await db.attachmentReceipt.deleteMany({ where: { tenantId: current.id } });
    await db.document.deleteMany({ where: { tenantId: current.id } });
    await db.fileAttachment.deleteMany({ where: { tenantId: current.id } });
    await destroyThrowawayTenant(db, current);
  }
  await db.$disconnect();
});

const evidenceUrl = (slug: string, documentId: string) => `/api/t/${slug}/evidence/${documentId}`;

/** Sin seguir redirecciones: así se distingue «te entrego el archivo» (303 al almacén) de «te saco» (307). */
const getRaw = (page: Page, url: string) => page.request.get(url, { maxRedirects: 0 });

const card = (page: Page) => page.getByTestId(`trip-card-${tripId}`).locator("visible=true").first();

async function photoDocument() {
  return db.document.findFirstOrThrow({ where: { tenantId: tenant.id, tripId, mimeType: "image/jpeg" } });
}

test("EVIDENCE-001 operaciones ve foto, firma y observación antes de aprobar", async ({ page, browser }) => {
  // La foto entra por el camino real del conductor (cuarentena, antivirus, publicación) y se liga a la prueba.
  const driverContext = await browser.newContext();
  const driverPage = await driverContext.newPage();
  await login(driverPage, driverUser.email, driverUser.password);
  const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#225588" } }).jpeg().toBuffer();
  const upload = await driverPage.request.post(`/api/t/${tenant.slug}/driver/attachment`, {
    headers: { Origin: "http://localhost:3000" },
    multipart: { idempotencyKey: `ev-${Date.now()}`, tripId, file: { name: "entrega.jpg", mimeType: "image/jpeg", buffer: jpeg } },
  });
  expect(await upload.json()).toMatchObject({ receipt: "ACCEPTED", fileStatus: "AVAILABLE" });
  await driverContext.close();
  const photo = await photoDocument();
  await db.document.update({ where: { id: photo.id }, data: { proofId } });

  await login(page, tenant.ops.email, tenant.ops.password);
  await page.goto(`/t/${tenant.slug}/trips`);
  await expect(card(page).getByText(`Observación: ${OBSERVATION}`)).toBeVisible();
  await expect(card(page).getByRole("img", { name: "Firma de Ana Receptora" })).toBeVisible();
  const link = card(page).getByRole("link", { name: "Ver foto entrega.jpg" });
  await expect(link).toHaveAttribute("href", evidenceUrl(tenant.slug, photo.id));

  const response = await getRaw(page, evidenceUrl(tenant.slug, photo.id));
  expect(response.status()).toBe(303);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const file = await page.request.get(response.headers().location);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-disposition"]).toContain("inline");
  expect((await sharp(await file.body()).metadata()).format).toBe("jpeg");
  const logged = await db.auditLog.findFirst({ where: { tenantId: tenant.id, action: "evidence.view", entityId: photo.id } });
  expect(logged?.actorRole).toBe("OPERATIONS_MANAGER");

  // Tras aprobar: la foto sigue a mano, el POD se puede descargar y la firma ya no se repite en la pantalla.
  await card(page).getByRole("button", { name: "Aprobar evidencia y generar POD" }).click();
  await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: tripId } })).status, { timeout: 60_000 }).toBe("EVIDENCE_APPROVED");
  await page.reload();
  await expect(card(page).getByRole("link", { name: /^Descargar .*-pod\.pdf$/i })).toBeVisible();
  await expect(card(page).getByRole("link", { name: "Ver foto entrega.jpg" })).toBeVisible();
  await expect(card(page).getByRole("img", { name: "Firma de Ana Receptora" })).toHaveCount(0);
  const pod = await db.document.findFirstOrThrow({ where: { tenantId: tenant.id, tripId, mimeType: "application/pdf" } });
  const podResponse = await getRaw(page, evidenceUrl(tenant.slug, pod.id));
  expect(podResponse.status()).toBe(303);
  const podFile = await page.request.get(podResponse.headers().location);
  expect(podFile.headers()["content-disposition"]).toContain("attachment");
  const podBytes = await podFile.body();
  expect(podBytes.subarray(0, 4).toString()).toBe("%PDF");
  // La firma va dibujada en el POD de la app compilada: allí pdfkit usa otro `Buffer` que en las pruebas unitarias.
  expect(pdfText(podBytes)).toContain("Firma capturada digitalmente por Ana Receptora");
  expect(pdfText(podBytes)).not.toContain("no representable");
  expect(podBytes.toString("latin1")).toContain("/Subtype /Image");
});

test("EVIDENCE-002 el despachador ve el nombre del archivo, pero no puede abrirlo", async ({ page }) => {
  const photo = await photoDocument();
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(`/t/${tenant.slug}/trips`);
  await expect(card(page).getByText("entrega.jpg")).toBeVisible();
  await expect(card(page).getByRole("link", { name: /Ver foto|Descargar/ })).toHaveCount(0);
  await expect(card(page).getByRole("img", { name: /Firma de/ })).toHaveCount(0);
  const response = await getRaw(page, evidenceUrl(tenant.slug, photo.id));
  expect(response.status()).toBe(307);
  expect(response.headers().location).not.toContain("X-Amz");
});

test("EVIDENCE-003 otra empresa, ids raros, documentos sin prueba y archivos sin liberar no se entregan", async ({ page, browser }) => {
  const photo = await photoDocument();

  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await login(otherPage, other.ops.email, other.ops.password);
  // Con su propia empresa en la ruta, el id ajeno no existe; con la ajena, no tiene membresía.
  expect((await getRaw(otherPage, evidenceUrl(other.slug, photo.id))).status()).toBe(404);
  const foreign = await getRaw(otherPage, evidenceUrl(tenant.slug, photo.id));
  expect(foreign.status()).toBe(307);
  expect(foreign.headers().location).not.toContain("X-Amz");
  await otherContext.close();

  await login(page, tenant.ops.email, tenant.ops.password);
  expect((await getRaw(page, evidenceUrl(tenant.slug, "no-es-un-id"))).status()).toBe(404);

  await db.fileAttachment.updateMany({ where: { tenantId: tenant.id, objectKey: photo.objectKey }, data: { status: "PENDING_SCAN" } });
  expect((await getRaw(page, evidenceUrl(tenant.slug, photo.id))).status()).toBe(403);
  await db.fileAttachment.updateMany({ where: { tenantId: tenant.id, objectKey: photo.objectKey }, data: { status: "AVAILABLE" } });

  await db.document.update({ where: { id: photo.id }, data: { proofId: null } });
  expect((await getRaw(page, evidenceUrl(tenant.slug, photo.id))).status()).toBe(404);
});

test("EVIDENCE-004 el cliente descarga el POD desde «Documentos autorizados»; lo demás sigue cerrado", async ({ page, browser }) => {
  const pod = await db.document.findFirstOrThrow({ where: { tenantId: tenant.id, tripId, mimeType: "application/pdf" } });
  const documentUrl = (documentId: string) => `/api/t/${tenant.slug}/documents/${documentId}`;

  await login(page, portalEmail, PORTAL_PASSWORD);
  await page.goto(`/t/${tenant.slug}/portal`);
  await expect(page.locator(`a[href="${documentUrl(pod.id)}"]`).locator("visible=true").first()).toBeVisible();
  const response = await getRaw(page, documentUrl(pod.id));
  expect(response.status()).toBe(303);
  const file = await page.request.get(response.headers().location);
  expect(file.headers()["content-disposition"]).toContain("attachment");
  expect((await file.body()).subarray(0, 4).toString()).toBe("%PDF");

  // Un archivo con autor, sin registro de antivirus y que no es el POD del servidor no se entrega.
  const unclassified = await db.document.create({
    data: {
      tenantId: tenant.id, customerAccountId: pod.customerAccountId, tripId, filename: "suelto.pdf", mimeType: "application/pdf",
      sizeBytes: 10, bucket: BUCKET, objectKey: `tenants/${tenant.slug}/trips/suelto-${tenant.stamp}.pdf`,
      visibility: "CUSTOMER_VISIBLE", uploadedById: pod.uploadedById,
    },
  });
  expect((await getRaw(page, documentUrl(unclassified.id))).status()).toBe(403);

  // Otro cliente de la misma empresa no ve el POD.
  const strangerContext = await browser.newContext();
  const strangerPage = await strangerContext.newPage();
  await login(strangerPage, strangerEmail, PORTAL_PASSWORD);
  expect((await getRaw(strangerPage, documentUrl(pod.id))).status()).toBe(404);
  await strangerContext.close();
});
