import argon2 from "argon2";
import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-069: ubicación en vivo del conductor, de punta a punta en un tenant descartable. El módulo nace apagado.
 * El servidor de pruebas declara la revisión legal (ver `playwright.config.ts`); el bloqueo sin ella lo cubren
 * las pruebas unitarias y de base de datos. Locators con `:visible` por la copia oculta del streaming de Next.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };
let driverAccount: { id: string; email: string };
let tripId: string;
const DRIVER_PASSWORD = "Driver-E2E-2026-Pass!";

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despacho-vivo");
  driverAccount = await db.user.create({
    data: { name: "Conductor En Vivo", email: `vivo-${tenant.stamp}@e2e.local`, passwordHash: await argon2.hash(DRIVER_PASSWORD, { type: argon2.argon2id }), emailVerified: true },
  });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: driverAccount.id, role: "DRIVER" } });
  const driver = await db.driver.create({ data: { tenantId: tenant.id, userId: driverAccount.id, code: "ZZ-VIVO-1", name: "Conductor En Vivo", license: "LIC-V" } });
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-VIVO", name: "Cliente Vivo E2E" } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, active: true } });
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: serviceType.id, driverId: driver.id,
        reference: `ZZ-VIVO-${tenant.stamp}`, status: "IN_TRANSIT", origin: "Colón", destination: "Balboa", scheduledAt: new Date(),
      },
    })
  ).id;
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("LIVE-001 apagado por defecto; con consentimiento se comparte durante el viaje, lo ve el mando y al retirar se borra", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const points = () => db.tripLivePosition.findMany({ where: { tenantId: tenant.id }, orderBy: { capturedAt: "asc" } });

  const driverContext = await browser.newContext({ baseURL, permissions: ["geolocation"], geolocation: { latitude: 8.98, longitude: -79.52, accuracy: 15 } });
  const driverPage = await driverContext.newPage();
  const openDriver = async () => {
    await driverPage.goto(`/t/${tenant.slug}/driver`, { waitUntil: "domcontentloaded" });
    await driverPage.waitForLoadState("networkidle");
  };
  const consentCard = driverPage.locator('[data-testid="live-location-consent"]:visible');
  const sharingCard = driverPage.locator('[data-testid="live-location-sharing"]:visible');

  await login(driverPage, driverAccount.email, DRIVER_PASSWORD);
  await openDriver();
  await expect(driverPage.getByTestId(`driver-trip-card-${tripId}`).first()).toBeVisible({ timeout: 60_000 });
  await expect(consentCard).toHaveCount(0);

  // Módulo apagado: la pantalla de operaciones no existe ni para el propietario.
  await login(page, tenant.owner.email, tenant.owner.password);
  const off = await page.goto(`/t/${tenant.slug}/live`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Página no encontrada" }).first()).toBeVisible({ timeout: 60_000 });
  expect(off).not.toBeNull();

  // El propietario lo enciende desde Configuración.
  await page.goto(`/t/${tenant.slug}/settings`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const moduleRow = page.locator("#modulos li:visible", { hasText: "Ubicación en vivo del conductor" });
  await expect(moduleRow).toContainText("Apagado");
  await moduleRow.getByRole("button", { name: "Activar" }).click();
  await expect(page.locator("#modulos li:visible", { hasText: "Ubicación en vivo del conductor" })).toContainText("Activo", { timeout: 30_000 });

  // Sin consentimiento no hay envío, aunque el teléfono permita la ubicación.
  await openDriver();
  await expect(consentCard).toContainText("Usted no ha aceptado. Es voluntario.", { timeout: 60_000 });
  await expect(sharingCard).toHaveCount(0);
  await page.goto(`/t/${tenant.slug}/live`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(`[data-testid="live-trip-${tripId}"]:visible`)).toContainText("Sin posición reciente", { timeout: 60_000 });

  await consentCard.getByRole("button", { name: "Acepto compartir mi ubicación" }).click();
  await expect(sharingCard).toContainText("Compartiendo con operaciones.", { timeout: 60_000 });
  await expect.poll(async () => (await points()).length, { timeout: 30_000 }).toBe(1);
  expect((await points())[0]).toMatchObject({ tripId, latitude: 8.98, longitude: -79.52, source: "APP" });


  // Traccar Client: el conductor crea su código y el «teléfono» envía un formulario sin cookies.
  const device = driverPage.locator('[data-testid="live-location-device"]:visible');
  await device.locator("summary").click();
  await device.getByRole("button", { name: "Crear código" }).click();
  await expect(device.getByLabel("Identificador del dispositivo")).toBeVisible({ timeout: 30_000 });
  const code = await device.getByLabel("Identificador del dispositivo").inputValue();
  const path = new URL(await device.getByLabel("Dirección del servidor").inputValue()).pathname;
  expect(path).toBe("/api/live-location/device");
  expect((await db.driverLocationDevice.findFirstOrThrow({ where: { tenantId: tenant.id } })).codeHash).not.toContain(code);

  const phone = await browser.newContext({ baseURL });
  const report = (id: string, lat: string, secondsAgo: number) =>
    phone.request.post(path, { form: { id, lat, lon: "-79.6", timestamp: String(Math.floor(Date.now() / 1000) - secondsAgo), accuracy: "20" } });
  expect((await report("codigo-inventado", "9.5", 0)).status()).toBe(401);
  // Antes del punto de la pantalla y a más de 30 s de él: se guarda como parte del mismo recorrido.
  const before = (await points())[0].capturedAt.getTime();
  expect((await report(code, "9.01", Math.ceil((Date.now() - before) / 1000) + 40)).status()).toBe(200);
  await expect.poll(async () => (await points()).map((point) => point.source)).toEqual(["DEVICE", "APP"]);
  // El código nunca se acepta por la URL: quedaría en los registros de acceso.
  expect((await phone.request.get(`${path}?id=${code}&lat=1&lon=1`)).status()).toBe(405);

  // Pausar es del conductor, se guarda en el servidor y vale también para el teléfono.
  await sharingCard.getByRole("button", { name: "Pausar" }).click();
  await expect(sharingCard).toContainText("En pausa: no se envía nada.");
  await expect
    .poll(async () => (await db.driverLiveLocationConsent.findFirstOrThrow({ where: { tenantId: tenant.id } })).pausedAt)
    .not.toBeNull();
  expect((await report(code, "9.03", 0)).status()).toBe(200);
  expect(await points()).toHaveLength(2);
  await openDriver();
  await expect(sharingCard).toContainText("En pausa: no se envía nada.", { timeout: 60_000 });
  await sharingCard.getByRole("button", { name: "Volver a compartir" }).click();
  await expect(sharingCard).toContainText("Compartiendo con operaciones.", { timeout: 60_000 });

  // El propietario ve la última posición y el recorrido; un despachador no llega a la pantalla. La pantalla del
  // conductor se cierra antes para que el recuento no cambie mientras se mira.
  await driverPage.goto("about:blank");
  const total = (await points()).length;
  await page.goto(`/t/${tenant.slug}/live`, { waitUntil: "domcontentloaded" });
  const card = page.locator(`[data-testid="live-trip-${tripId}"]:visible`);
  await expect(card).toContainText("8.98000, -79.52000", { timeout: 60_000 });
  await expect(card).toContainText("Conductor En Vivo");
  await expect(card).toContainText(`Recorrido reciente (${total})`);
  const dispatcherContext = await browser.newContext({ baseURL });
  const dispatcherPage = await dispatcherContext.newPage();
  await login(dispatcherPage, dispatcher.email, dispatcher.password);
  await dispatcherPage.goto(`/t/${tenant.slug}/live`, { waitUntil: "domcontentloaded" });
  await dispatcherPage.waitForLoadState("networkidle");
  expect(dispatcherPage.url()).not.toContain("/live");
  await expect(dispatcherPage.locator(`[data-testid="live-trip-${tripId}"]`)).toHaveCount(0);
  await dispatcherContext.close();

  // Retirar borra las posiciones y anula el código del teléfono.
  await openDriver();
  await consentCard.getByRole("button", { name: "Retirar mi consentimiento" }).click();
  await expect(consentCard).toContainText("Usted no ha aceptado", { timeout: 30_000 });
  await expect.poll(async () => (await points()).length).toBe(0);
  expect((await report(code, "9.02", 0)).status()).toBe(401);
  await expect(sharingCard).toHaveCount(0);

  // Cerrar sesión anula el código: el teléfono que quede encendido ya no puede enviar en su nombre.
  await consentCard.getByRole("button", { name: "Acepto compartir mi ubicación" }).click();
  await expect(device).toBeVisible({ timeout: 30_000 });
  await device.locator("summary").click();
  await device.getByRole("button", { name: "Crear código" }).click();
  await expect(device.getByLabel("Identificador del dispositivo")).toBeVisible({ timeout: 30_000 });
  const second = await device.getByLabel("Identificador del dispositivo").inputValue();
  await driverPage.getByRole("button", { name: "Salir" }).click();
  await driverPage.waitForURL(/\/login/, { timeout: 60_000 });
  expect((await report(second, "9.04", 0)).status()).toBe(401);
  await phone.close();
  await driverContext.close();
});
