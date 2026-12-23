import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * D9 (ADR-071): el conductor cierra y vuelve a abrir la app sin señal y ve su viaje asignado, desde una copia mínima
 * guardada en el teléfono. Todo ocurre en un tenant descartable.
 */
config({ path: ".env.local" });

const db = new PrismaClient();
const KEY = "nci-lct:driver-view";

let tenant: ThrowawayTenant;
let driverAccount: { id: string; email: string; password: string };
let tripId: string;
let reference: string;
let otherReference: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  driverAccount = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  const driver = await db.driver.create({
    data: { tenantId: tenant.id, userId: driverAccount.id, code: "DR-D9", name: "Conductor D9", license: "LIC-D9", status: "AVAILABLE" },
  });
  const other = await db.driver.create({ data: { tenantId: tenant.id, code: "DR-OTRO", name: "Otro", license: "LIC-O", status: "AVAILABLE" } });
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CL-D9", name: "Cliente Reservado D9" } });
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, requiresEquipment: false } })).id;
  const vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "VH-D9", plate: "D9-0001", type: "Camión" } })).id;

  const trip = async (name: string, driverId: string, origin: string) =>
    db.trip.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: customer.id,
        serviceTypeId,
        reference: `${name}-${tenant.stamp.slice(-5)}`,
        status: "ASSIGNED",
        origin,
        destination: "Bodega D9",
        scheduledAt: new Date(Date.now() + 60 * 60_000),
        driverId,
        vehicleId,
        customerVisibleStatus: "Unidad asignada",
        routePoints: [],
      },
    });
  const mine = await trip("D9", driver.id, "Puerto D9");
  tripId = mine.id;
  reference = mine.reference;
  otherReference = (await trip("AJENO", other.id, "Puerto Ajeno")).reference;
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

async function waitForServiceWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });
}

const stored = (page: Page) => page.evaluate((key) => window.localStorage.getItem(key), KEY);

async function openDriver(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, driverAccount.email, driverAccount.password);
  await page.waitForURL(`**/t/${tenant.slug}/driver`);
  await waitForServiceWorker(page);
  return { context, page };
}

/**
 * Cierra la app, se pierde la señal y se abre de nuevo, como al tocar el icono. La pestaña se descarga entera
 * (`about:blank`) antes de cortar: Playwright solo simula la falta de señal para el service worker en la primera
 * navegación sin red (ver L7-004), y en una pestaña nueva no la aplica.
 */
async function reopenOffline(context: BrowserContext, page: Page, path: string) {
  await page.goto("about:blank");
  await context.setOffline(true);
  await page.goto(path);
  return page;
}

test.describe("D9 abrir la app del conductor sin señal", () => {
  test.describe.configure({ mode: "serial" });

  test("D9-001 cerrar y reabrir sin señal muestra su viaje, y nada de otros", async ({ browser }) => {
    const { context, page } = await openDriver(browser);
    await expect.poll(() => stored(page)).toContain(reference);

    const copy = (await stored(page)) as string;
    expect(copy).not.toContain(otherReference);
    expect(copy).not.toContain("Cliente Reservado D9");
    expect(copy).not.toContain(tripId);
    expect(copy).not.toContain(driverAccount.email);

    const app = await reopenOffline(context, page, "/inicio");
    await expect(app.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    const card = app.getByRole("article").filter({ hasText: reference });
    await expect(card).toContainText("Puerto D9");
    await expect(card).toContainText("Bodega D9");
    await expect(card).toContainText("VH-D9");
    await expect(card).toContainText("Asignado");
    await expect(app.getByText(otherReference)).toHaveCount(0);

    // El service worker sigue sin guardar ninguna página con sesión.
    const cached = await app.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname);
      return urls;
    });
    expect(cached.filter((path) => path === "/inicio" || path.startsWith("/t/"))).toEqual([]);
    await context.close();
  });

  test("D9-002 un paso guardado sin señal se ve al reabrir y se envía al volver", async ({ browser }) => {
    const { context, page } = await openDriver(browser);
    await expect.poll(() => stored(page)).toContain(reference);
    await context.setOffline(true);
    await page.getByRole("button", { name: "Confirmar acción" }).click();
    await expect(page.getByText("Pendiente de enviar")).toBeVisible();

    // Recargar es reabrir: ya sin señal no se puede pasar antes por `about:blank` (ver `reopenOffline`).
    await page.reload();
    const app = page;
    await expect(app.getByRole("article").filter({ hasText: reference })).toContainText("1 paso guardado sin enviar");

    await context.setOffline(false);
    await app.getByRole("link", { name: "Reintentar" }).click();
    await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: tripId } })).status, { timeout: 20_000 }).toBe("DRIVER_CONFIRMED");
    await context.close();
  });

  test("D9-003 al salir se borra la copia", async ({ browser }) => {
    const { context, page } = await openDriver(browser);
    await expect.poll(() => stored(page)).toContain(reference);
    await page.getByRole("button", { name: "Salir" }).click();
    await page.waitForURL("**/login");
    expect(await stored(page)).toBeNull();

    const app = await reopenOffline(context, page, "/inicio");
    await expect(app.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    await expect(app.getByText(reference)).toHaveCount(0);
    await context.close();
  });

  test("D9-004 si en el teléfono entra otra persona, la copia desaparece", async ({ browser }) => {
    const { context, page } = await openDriver(browser);
    await expect.poll(() => stored(page)).toContain(reference);
    await context.clearCookies();
    await login(page, tenant.ops.email, tenant.ops.password);
    expect(await stored(page)).toBeNull();
    await context.close();
  });

  test("D9-005 la copia caduca y entonces no se muestra", async ({ browser }) => {
    const { context, page } = await openDriver(browser);
    await expect.poll(() => stored(page)).toContain(reference);
    const lifetime = await page.evaluate((key) => {
      const view = JSON.parse(window.localStorage.getItem(key) as string);
      const hours = (view.expiresAt - view.savedAt) / 3_600_000;
      view.expiresAt = Date.now() - 1_000;
      window.localStorage.setItem(key, JSON.stringify(view));
      return hours;
    }, KEY);
    expect(lifetime).toBe(24);

    const app = await reopenOffline(context, page, "/inicio");
    await expect(app.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    await expect(app.getByText(reference)).toHaveCount(0);
    expect(await stored(app)).toBeNull();
    await context.close();
  });
});
