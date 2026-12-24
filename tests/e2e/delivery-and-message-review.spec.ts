import { test, expect, type Browser, type Page } from "@playwright/test";
import { config } from "dotenv";
import argon2 from "argon2";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { gotoSettled, waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-077: el mensaje del conductor no llega al cliente hasta que operaciones lo revisa, y una entrega sin foto
 * liberada no se puede aprobar (la pantalla dice por qué y qué hacer).
 */

config({ path: ".env.local" });

const db = new PrismaClient();
const PORTAL_PASSWORD = "PortalE2E!2026pass";
let tenant: ThrowawayTenant;
let driver: { email: string; password: string };
let dispatcher: { email: string; password: string };
let portalEmail: string;
let tripId: string;
let deliveryTripId: string;
let reference: string;

test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despacho");
  driver = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  const userId = (await db.user.findUniqueOrThrow({ where: { email: driver.email } })).id;
  const driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId, code: "ZZ-C1", name: "Conductor ZZ", license: "L" } })).id;
  const customerAccountId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente ZZ" } })).id;
  const user = await db.user.create({
    data: {
      name: "Portal E2E", email: `portal-${tenant.stamp}@e2e.local`, emailVerified: true,
      passwordHash: await argon2.hash(PORTAL_PASSWORD, { type: argon2.argon2id }),
    },
  });
  portalEmail = user.email;
  await db.customerMembership.create({ data: { tenantId: tenant.id, userId: user.id, customerAccountId, role: "CUSTOMER_ADMIN" } });
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  const base = { tenantId: tenant.id, customerAccountId, serviceTypeId, driverId, origin: "Balboa", destination: "Colón", scheduledAt: new Date() };
  reference = `ZZ-${tenant.stamp}-MSG`;
  tripId = (await db.trip.create({ data: { ...base, reference, status: "IN_TRANSIT" } })).id;
  const delivery = await db.trip.create({ data: { ...base, reference: `ZZ-${tenant.stamp}-POD`, status: "EVIDENCE_SUBMITTED" } });
  deliveryTripId = delivery.id;
  const proof = await db.proofOfDelivery.create({
    data: { tenantId: tenant.id, tripId: delivery.id, receiverName: "Ana Receptora", signatureSvg: "data:," },
  });
  // Lo que queda hoy sin antivirus: un PDF en cuarentena y ninguna foto.
  await db.fileAttachment.create({
    data: {
      tenantId: tenant.id, tripId: delivery.id, proofId: proof.id, uploadedById: userId, filename: "acta.pdf",
      mimeType: "application/pdf", sizeBytes: 10, bucket: "b", quarantineKey: `quarantine/zz/${tenant.stamp}/acta.pdf`, status: "PENDING_SCAN",
    },
  });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  await db.fileAttachment.deleteMany({ where: { tenantId: tenant.id } });
  await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

async function session(browser: Browser, email: string, password: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await login(page, email, password);
  return page;
}

const open = (page: Page, path: string) => gotoSettled(page, `/t/${tenant.slug}${path}`);
const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

async function reportFromDriverApp(page: Page, internal: string, message: string) {
  await open(page, "/driver");
  const card = visible(page, `driver-trip-card-${tripId}`);
  await expect(card.getByText("Operaciones lo revisa antes de que el cliente lo vea en su portal.")).toBeVisible();
  await card.getByLabel("Descripción interna de incidencia").fill(internal);
  await card.getByLabel("Mensaje para el cliente").fill(message);
  await card.getByRole("button", { name: "Reportar" }).click();
  await expect.poll(() => db.incident.count({ where: { tenantId: tenant.id, internalDescription: internal } }), { timeout: 60_000 }).toBe(1);
  return db.incident.findFirstOrThrow({ where: { tenantId: tenant.id, internalDescription: internal } });
}

test("MSG-001 el mensaje del conductor se revisa: se corrige y publica, o se descarta", async ({ browser }) => {
  const driverPage = await session(browser, driver.email, driver.password);
  const first = await reportFromDriverApp(driverPage, "Fila en la garita", "vamos tarde x la fila");
  await expect(driverPage.getByText("Operaciones revisará el mensaje antes de que el cliente lo vea.").filter({ visible: true })).toBeVisible();
  const second = await reportFromDriverApp(driverPage, "Discusión en la garita", "el guardia no quiere trabajar");

  const portal = await session(browser, portalEmail, PORTAL_PASSWORD);
  await open(portal, "/portal");
  await expect(portal.locator("body")).not.toContainText("vamos tarde");
  await expect(portal.locator("body")).not.toContainText("el guardia");

  const ops = await session(browser, dispatcher.email, dispatcher.password);
  await open(ops, "");
  await ops.getByRole("link", { name: /2 mensajes para clientes por revisar/ }).click();
  await ops.waitForURL(/ver=revisar/);
  await waitForStreamSettled(ops);
  await expect(ops.getByRole("link", { name: "Por revisar (2)" }).filter({ visible: true })).toBeVisible();

  const card = visible(ops, `incident-card-${first.id}`);
  await card.getByLabel("Mensaje para el cliente").fill("Hay una demora en la entrada de la terminal.");
  await card.getByRole("button", { name: "Publicar para el cliente" }).click();
  await expect.poll(async () => (await db.incident.findUniqueOrThrow({ where: { id: first.id } })).visibleToCustomer).toBe(true);
  await expect(card).toHaveCount(0);

  const rejected = visible(ops, `incident-card-${second.id}`);
  await rejected.getByRole("button", { name: "Descartar mensaje" }).click();
  await rejected.getByRole("button", { name: "Sí, descartar" }).click();
  await expect.poll(async () => (await db.incident.findUniqueOrThrow({ where: { id: second.id } })).customerMessage).toBeNull();
  await expect(rejected).toHaveCount(0);
  await expect(ops.getByText("No hay mensajes pendientes de revisión.").filter({ visible: true })).toBeVisible();

  await open(portal, "/portal");
  const section = portal.locator("#incidencias:visible");
  await expect(section).toContainText("Hay una demora en la entrada de la terminal.");
  await expect(portal.locator("body")).not.toContainText("vamos tarde");
  await expect(portal.locator("body")).not.toContainText("el guardia");

  for (const page of [driverPage, portal, ops]) await page.context().close();
});

test("POD-001 sin foto liberada no se puede aprobar y la tarjeta dice qué hacer", async ({ page }) => {
  await login(page, tenant.ops.email, tenant.ops.password);
  await open(page, `/trips?viaje=${deliveryTripId}`);
  const card = visible(page, `trip-card-${deliveryTripId}`);
  await expect(card.getByTestId("proof-approval-block")).toContainText("no tiene ninguna foto que se pueda abrir");
  await expect(card.getByTestId("proof-approval-block")).toContainText("Rechace la evidencia");
  await expect(card.getByRole("button", { name: "Aprobar evidencia y generar POD" })).toBeDisabled();

  await card.getByText("Rechazar evidencia").first().click();
  await card.getByLabel("Motivo del rechazo").fill("Falta la foto de la entrega");
  await card.getByRole("button", { name: "Rechazar evidencia" }).click();
  await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: deliveryTripId } })).status).toBe("EVIDENCE_PENDING");
});
