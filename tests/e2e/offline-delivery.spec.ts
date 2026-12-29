import { test, expect, type Locator, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * Entrega registrada sin señal (ADR-093): al volver sale una sola vez y las dos pestañas se enteran, la que el
 * servidor rechaza se ve y no se pierde, y la que no se ha enviado se advierte y se borra del teléfono al salir desde
 * cualquier pantalla.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let driver: { id: string; email: string; password: string };
let tripId: string;
let exitTripId: string;
let sentTripId: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  driver = await createThrowawayMember(db, tenant, "DRIVER", "sin-senal");
  const driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: driver.id, code: "ZZ-SS", name: "Sin Señal", license: "L" } })).id;
  const vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-VS", plate: `SS-${tenant.stamp}`, type: "CAMION" } })).id;
  const customerAccountId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente sin señal" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  const createTrip = async (suffix: string) => (await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId, serviceTypeId, driverId, vehicleId, reference: `ZZ-${tenant.stamp}-${suffix}`,
      origin: "Balboa", destination: "Colón", status: "DELIVERY_IN_PROGRESS", scheduledAt: new Date(Date.now() - 3600_000),
    },
  })).id;
  tripId = await createTrip("RECHAZO");
  exitTripId = await createTrip("SALIDA");
  sentTripId = await createTrip("ENVIO");
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

async function sign(page: Page, pad: Locator) {
  await pad.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await pad.hover({ position: { x: 30, y: 40 } });
  const box = (await pad.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 70, { steps: 8 });
  await page.mouse.move(box.x + 200, box.y + 35, { steps: 8 });
  await page.mouse.up();
}

async function openCard(page: Page, id: string) {
  await login(page, driver.email, driver.password);
  await page.goto(`/t/${tenant.slug}/driver`);
  await waitForStreamSettled(page);
  await expect(page.locator(`[data-testid="driver-trip-card-${id}"]:visible`).getByRole("button", { name: "Registrar evidencia y firma" }))
    .toBeEnabled({ timeout: 60_000 });
}

const PDF = { name: "guia.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n") };

async function captureDelivery(page: Page, id: string, receiver: string, file: { name: string; mimeType: string; buffer: Buffer } = PDF) {
  const card = page.locator(`[data-testid="driver-trip-card-${id}"]:visible`);
  await card.getByLabel("Nombre del receptor").fill(receiver);
  await card.getByLabel("Fotografía o documento de evidencia").setInputFiles(file);
  await sign(page, card.locator("canvas"));
  await card.getByRole("button", { name: "Registrar evidencia y firma" }).click();
  await expect(card.getByText("Entrega guardada en este teléfono")).toBeVisible({ timeout: 30_000 });
}

/** Entregas que quedan guardadas en el teléfono. */
const storedDeliveries = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("nci-lct-deliveries");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          if (!database.objectStoreNames.contains("deliveries")) return resolve(0);
          const count = database.transaction("deliveries").objectStore("deliveries").count();
          count.onsuccess = () => {
            database.close();
            resolve(count.result);
          };
        };
      }),
  );

test("la entrega capturada sin señal sale una sola vez al volver, y la otra pestaña se entera", async ({ page }) => {
  test.setTimeout(150_000);
  await openCard(page, sentTripId);
  const other = await page.context().newPage();
  await other.goto(`/t/${tenant.slug}/driver`);
  await waitForStreamSettled(other);
  const photo = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 300 } });

  await page.context().setOffline(true);
  await captureDelivery(page, sentTripId, "Receptora en puerto", { name: "guia.png", mimeType: "image/png", buffer: photo });
  expect(await db.proofOfDelivery.count({ where: { tenantId: tenant.id, tripId: sentTripId } })).toBe(0);
  await page.context().setOffline(false);

  await expect.poll(() => db.proofOfDelivery.count({ where: { tenantId: tenant.id, tripId: sentTripId } }), { timeout: 60_000 }).toBe(1);
  await expect.poll(() => storedDeliveries(page)).toBe(0);
  // Volver a la otra pestaña: relee el teléfono y no sigue diciendo «sin enviar».
  await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(other.getByRole("region", { name: "Entregas en este teléfono" })).toHaveCount(0);
  await expect.poll(() => db.proofOfDelivery.count({ where: { tenantId: tenant.id, tripId: sentTripId } })).toBe(1);
});

test("la entrega guardada sobre un viaje cancelado se rechaza, se ve y se puede descartar", async ({ page }) => {
  test.setTimeout(150_000);
  await openCard(page, tripId);
  await page.context().setOffline(true);
  await captureDelivery(page, tripId, "Receptora sin señal");

  await db.trip.update({ where: { id: tripId }, data: { status: "CANCELLED" } });
  await page.context().setOffline(false);

  const panel = page.getByRole("region", { name: "Entregas en este teléfono" });
  await expect(panel).toContainText("No se aceptó", { timeout: 60_000 });
  await expect(panel).toContainText("Cancelado");
  await expect(panel).toContainText("Receptora sin señal");
  // La pantalla se relee: el viaje cancelado ya no está en la lista prometiendo que la entrega «se enviará sola».
  await expect(page.getByTestId(`driver-trip-card-${tripId}`)).toHaveCount(0);
  expect(await db.proofOfDelivery.count({ where: { tenantId: tenant.id, tripId } })).toBe(0);

  await panel.getByRole("button", { name: "Descartar" }).click();
  await panel.getByRole("button", { name: "Sí, descartar" }).click();
  await expect(panel).toHaveCount(0);
});

test("salir desde Avisos advierte y borra del teléfono la entrega sin enviar", async ({ page }) => {
  test.setTimeout(150_000);
  await openCard(page, exitTripId);
  // Sin envío, pero con la aplicación navegable: el resto de la red sigue.
  await page.route("**/driver/delivery", (route) => route.abort());
  await captureDelivery(page, exitTripId, "Receptor pendiente");
  expect(await storedDeliveries(page)).toBe(1);

  await page.goto(`/t/${tenant.slug}/notices`);
  await waitForStreamSettled(page);
  await page.getByRole("button", { name: "Salir" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("entrega(s)");
  await dialog.getByRole("button", { name: "Salir descartando" }).click();
  await page.waitForURL(/\/login/);
  expect(await storedDeliveries(page)).toBe(0);
});
