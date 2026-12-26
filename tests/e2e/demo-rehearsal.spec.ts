import { test, expect, type Locator, type Page } from "@playwright/test";
import argon2 from "argon2";
import { config } from "dotenv";
import sharp from "sharp";
import { PrismaClient } from "../../src/generated/prisma";
import { encryptSecret } from "../../src/lib/server/mfa-crypto";
import { login, SEED_TOTP_SECRET } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** Fallos hallados al ensayar la demostración de `docs/DEMO_EMPRESA_GUIDE.md` con cada rol. */

config({ path: ".env.local" });

const db = new PrismaClient();
const HOUR = 3600 * 1000;
const PLATFORM_PASSWORD = "Plataforma-E2E-2026-Throwaway!";
let tenant: ThrowawayTenant;
let driver: { email: string; password: string };
let dispatcher: { email: string; password: string };
let platformEmail: string;
let deliveryTripId: string;
let assignedTripId: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  await db.tenantFeature.create({ data: { tenantId: tenant.id, key: "module.containers", enabled: false } });
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despacho");
  const driverUser = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  driver = driverUser;
  const driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: driverUser.id, code: "ZZ-D1", name: "ZZ-D1", license: "L" } })).id;
  const vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-V1", plate: `ZZ-${tenant.stamp}`, type: "CAMION" } })).id;
  const customerAccountId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente de ensayo" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  const trip = (reference: string, status: "DELIVERY_IN_PROGRESS" | "DRIVER_CONFIRMED") =>
    db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId, serviceTypeId, reference, status,
        origin: "Puerto de Balboa", destination: "Zona Libre de Colón", scheduledAt: new Date(Date.now() - HOUR), driverId, vehicleId,
      },
    });
  deliveryTripId = (await trip(`ZZ-${tenant.stamp}-ENTREGA`, "DELIVERY_IN_PROGRESS")).id;
  assignedTripId = (await trip(`ZZ-${tenant.stamp}-AVANCE`, "DRIVER_CONFIRMED")).id;

  platformEmail = `plataforma-${tenant.stamp}@e2e.local`;
  const platform = await db.user.create({
    data: {
      name: "Plataforma E2E", email: platformEmail, emailVerified: true, platformRole: "PLATFORM_SUPER_ADMIN",
      passwordHash: await argon2.hash(PLATFORM_PASSWORD, { type: argon2.argon2id }),
    },
  });
  const mfa = encryptSecret(SEED_TOTP_SECRET);
  await db.userMfaSecret.create({
    data: { userId: platform.id, encryptedSecret: mfa.encrypted, iv: mfa.iv, authTag: mfa.authTag, algorithm: "SHA1", digits: 6, period: 30, verified: true, verifiedAt: new Date() },
  });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login", "mfa.verify", "auth.mfa.verify"] } } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

const card = (page: Page, tripId: string) => page.locator(`[data-testid="driver-trip-card-${tripId}"]:visible`);

async function sign(page: Page, pad: Locator) {
  await pad.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await pad.hover({ position: { x: 30, y: 40 } });
  const box = (await pad.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 70, { steps: 8 });
  await page.mouse.move(box.x + 200, box.y + 35, { steps: 8 });
  await page.mouse.up();
}

test("ENSAYO-001 la foto capturada pasa a «Listo» sola y queda unida a la entrega", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, driver.email, driver.password);
  await page.goto(`/t/${tenant.slug}/driver`);
  await waitForStreamSettled(page);
  const delivery = card(page, deliveryTripId);
  const jpeg = (background: string) => sharp({ create: { width: 320, height: 240, channels: 3, background } }).jpeg().toBuffer();

  await delivery.locator("input[type='file'][capture='environment']").setInputFiles({ name: "captura.jpg", mimeType: "image/jpeg", buffer: await jpeg("#336699") });
  // Sin recargar y sin esperar la pasada de cada 30 s.
  await expect(delivery.getByText("Listo", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(delivery.getByText("Todas sincronizadas")).toBeVisible();

  await delivery.getByLabel("Nombre del receptor").fill("Receptora de ensayo");
  await delivery.locator("input[name='evidenceFile']").setInputFiles({ name: "puerta.jpg", mimeType: "image/jpeg", buffer: await jpeg("#993333") });
  await sign(page, delivery.locator("canvas"));
  await delivery.getByRole("button", { name: "Registrar evidencia y firma" }).click();
  // Las dos fotos (la capturada y la del campo de archivo) cuelgan de la misma prueba de entrega.
  await expect
    .poll(() => db.document.count({ where: { tenantId: tenant.id, tripId: deliveryTripId, proofId: { not: null } } }), { timeout: 60_000 })
    .toBe(2);
});

test("ENSAYO-002 el aviso de «sin conexión» desaparece cuando la acción ya se envió", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, driver.email, driver.password);
  await page.goto(`/t/${tenant.slug}/driver`);
  await waitForStreamSettled(page);
  const trip = card(page, assignedTripId);
  const queued = trip.getByText("Se sincronizará cuando vuelva la conexión.");

  await page.context().setOffline(true);
  await trip.getByRole("button", { name: "Confirmar acción" }).click();
  await expect(queued).toBeVisible();
  await page.context().setOffline(false);
  await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: assignedTripId } })).status, { timeout: 60_000 }).not.toBe("DRIVER_CONFIRMED");
  await expect(queued).toHaveCount(0, { timeout: 30_000 });
});

test("ENSAYO-003 Configuración usa el menú de la empresa y no muestra claves técnicas", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/settings`);
  await waitForStreamSettled(page);
  const sidebar = page.locator("aside:visible nav").first();
  await expect(sidebar.getByRole("link", { name: "Usuarios" })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Viajes activos" })).toBeVisible();
  await expect(page.getByText("Portal del cliente: Incluida").filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/module\./)).toHaveCount(0);
});

test("ENSAYO-004 «Cambiar plan» muestra el plan actual y los módulos por su nombre", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, platformEmail, PLATFORM_PASSWORD);
  await page.goto(`/platform/tenants/${tenant.id}`);
  await waitForStreamSettled(page);
  await expect(page.locator("select[name='planCode']:visible")).toHaveValue("PROFESSIONAL");
  await expect(page.getByText("Módulo Contenedores: Apagado").filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/module\./)).toHaveCount(0);
});

test("ENSAYO-005 la activación de MFA cabe en un teléfono de 390 px", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto("/account/security/mfa/setup");
  const copy = page.getByRole("button", { name: "Copiar" });
  await expect(copy).toBeVisible({ timeout: 60_000 });
  const code = (await page.getByTestId("mfa-manual-secret").boundingBox())!;
  const button = (await copy.boundingBox())!;
  expect(button.x + button.width).toBeLessThanOrEqual(390);
  expect(code.x).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("ENSAYO-006 al terminar, la plataforma suspende la empresa y puede reactivarla", async ({ browser }) => {
  test.setTimeout(150_000);
  const signedIn = async (email: string, password: string) => {
    const page = await (await browser.newContext()).newPage();
    await login(page, email, password);
    return page;
  };
  const platform = await signedIn(platformEmail, PLATFORM_PASSWORD);
  const owner = await signedIn(tenant.owner.email, tenant.owner.password);
  const status = async () => (await db.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).status;
  const dashboard = new RegExp(`/t/${tenant.slug}/settings$`);

  await platform.goto(`/platform/tenants/${tenant.id}`);
  await waitForStreamSettled(platform);
  await platform.getByRole("button", { name: "Suspender empresa" }).click();
  await platform.getByRole("button", { name: "Sí, suspender" }).click();
  await expect.poll(status, { timeout: 30_000 }).toBe("SUSPENDED");
  await owner.goto(`/t/${tenant.slug}/settings`);
  await expect(owner).not.toHaveURL(dashboard);

  await platform.getByRole("button", { name: "Reactivar empresa" }).click();
  await expect.poll(status, { timeout: 30_000 }).toBe("ACTIVE");
  await owner.goto(`/t/${tenant.slug}/settings`);
  await expect(owner).toHaveURL(dashboard);
});
