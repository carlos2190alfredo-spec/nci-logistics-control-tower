import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * Lote 7 (ADR-066): uso sin conexión y aplicación instalada. Todo ocurre en un tenant descartable.
 */
config({ path: ".env.local" });

const db = new PrismaClient();
const ORIGIN = "http://localhost:3000";

let tenant: ThrowawayTenant;
let driverAccount: { id: string; email: string; password: string };
let driverId: string;
let customerId: string;
let serviceTypeId: string;
let vehicleId: string;
let tripSequence = 0;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  driverAccount = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  const driver = await db.driver.create({
    data: { tenantId: tenant.id, userId: driverAccount.id, code: "DR-L7", name: "Conductor L7", license: "LIC-L7", status: "AVAILABLE" },
  });
  driverId = driver.id;
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CL-L7", name: "Cliente L7" } });
  customerId = customer.id;
  serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, requiresEquipment: false } })).id;
  vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "VH-L7", plate: "L7-0001", type: "Camión" } })).id;
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

/** Deja un solo viaje activo del conductor: la pantalla queda sin ambigüedad. */
async function createOnlyTrip() {
  await db.trip.updateMany({ where: { tenantId: tenant.id, driverId }, data: { status: "CANCELLED" } });
  tripSequence += 1;
  const reference = `L7-${tenant.stamp.slice(-5)}-${tripSequence}`;
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customerId,
      serviceTypeId,
      reference,
      status: "ASSIGNED",
      origin: "Puerto L7",
      destination: "Bodega L7",
      scheduledAt: new Date(Date.now() + 60_000),
      eta: new Date(Date.now() + 3 * 60 * 60 * 1000),
      driverId,
      vehicleId,
      customerVisibleStatus: "Unidad asignada",
      routePoints: [
        { label: "Inicio", lat: 9.0, lng: -79.0 },
        { label: "Fin", lat: 9.1, lng: -79.1 },
      ],
    },
  });
  return { id: trip.id, reference };
}

function command(payload: Record<string, unknown>, localSequence: number) {
  return { schemaVersion: 1, idempotencyKey: randomUUID(), clientQueuedAt: new Date().toISOString(), localSequence, payload };
}

async function openDriver(browser: Browser, options: { serviceWorkers?: "allow" | "block" } = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await login(page, driverAccount.email, driverAccount.password);
  await page.waitForURL(`**/t/${tenant.slug}/driver`);
  return { context, page };
}

/** Espera a que el service worker controle la página: sin eso, la prueba no diría nada sobre él. */
async function waitForServiceWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    }
  });
}

async function countRecords(page: Page, database: string, store: string) {
  return page.evaluate(
    ({ database, store }) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(database);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(store)) return resolve(0);
          const request = db.transaction(store, "readonly").objectStore(store).count();
          request.onsuccess = () => {
            db.close();
            resolve(request.result);
          };
          request.onerror = () => reject(request.error);
        };
      }),
    { database, store },
  );
}

async function seedPhoto(page: Page, photo: { ownerKey: string; tripId: string; status: string }) {
  await page.evaluate(
    (photo) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("nci-lct-photos", 1);
        open.onupgradeneeded = () => {
          const store = open.result.createObjectStore("photos", { keyPath: "localPhotoId" });
          store.createIndex("owner_status", ["ownerKey", "status"]);
          store.createIndex("owner_trip", ["ownerKey", "tripId"]);
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("photos", "readwrite");
          tx.objectStore("photos").put({
            localPhotoId: crypto.randomUUID(),
            idempotencyKey: crypto.randomUUID(),
            ownerKey: photo.ownerKey,
            tripId: photo.tripId,
            status: photo.status,
            filename: "foto.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 4,
            blob: new Blob([new Uint8Array([255, 216, 255, 217])], { type: "image/jpeg" }),
            createdAt: Date.now(),
            attempts: 0,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    photo,
  );
}

test.describe("L7 sin conexión y aplicación instalada", () => {
  test("L7-001 sin sesión, los endpoints del conductor responden 401 y no redirigen (COD-08)", async ({ request }) => {
    const base = `/api/t/${tenant.slug}/driver`;
    const headers = { origin: ORIGIN };
    const trip = await createOnlyTrip();

    const sync = await request.post(`${base}/sync`, {
      headers: { ...headers, "content-type": "application/json" },
      data: { schemaVersion: 1, commands: [command({ actionType: "trip.transition", tripId: trip.id, nextStatus: "DRIVER_CONFIRMED" }, 1)] },
      maxRedirects: 0,
    });
    expect(sync.status()).toBe(401);

    const status = await request.get(`${base}/attachment?idempotencyKey=${randomUUID()}`, { maxRedirects: 0 });
    expect(status.status()).toBe(401);

    const upload = await request.post(`${base}/attachment`, {
      headers,
      multipart: { idempotencyKey: randomUUID(), tripId: trip.id },
      maxRedirects: 0,
    });
    expect(upload.status()).toBe(401);
  });

  test("L7-002 una incidencia demasiado larga se rechaza sola y no bloquea el lote (COD-06)", async ({ browser }) => {
    const trip = await createOnlyTrip();
    const { context, page } = await openDriver(browser);

    await expect(page.getByLabel("Descripción interna de incidencia")).toHaveAttribute("maxlength", "500");

    const response = await context.request.post(`/api/t/${tenant.slug}/driver/sync`, {
      headers: { origin: ORIGIN, "content-type": "application/json" },
      data: {
        schemaVersion: 1,
        commands: [
          command({ actionType: "trip.incident", tripId: trip.id, category: "Retraso", internalDescription: "x".repeat(501) }, 1),
          command({ actionType: "trip.transition", tripId: trip.id, nextStatus: "DRIVER_CONFIRMED" }, 2),
        ],
      },
    });
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.results.map((result: { status: string }) => result.status).sort()).toEqual(["ACCEPTED", "REJECTED"]);
    await context.close();
  });

  test("L7-003 sin señal, recargar la app muestra la pantalla propia «Sin conexión» (UI-01)", async ({ browser }) => {
    await createOnlyTrip();
    const { context, page } = await openDriver(browser);
    await waitForServiceWorker(page);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();

    await context.setOffline(false);
    await page.getByRole("link", { name: "Reintentar" }).click();
    await expect(page.getByRole("button", { name: "Confirmar acción" })).toBeVisible();
    await context.close();
  });

  test("L7-004 con la caché recién instalada, la pantalla «Sin conexión» no se rompe (UI-02)", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    await page.goto("/");
    await waitForServiceWorker(page);

    page.on("pageerror", (error) => errors.push(error.message));
    await context.setOffline(true);
    // El formulario de acceso no puede funcionar sin señal: tampoco se sirve desde la caché. Va primero porque,
    // tras abrir otra página sin red, la emulación de Playwright deja de aplicarse al service worker.
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    await page.goto("/offline");
    await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Reintentar" })).toBeVisible();
    // Autónoma: sin scripts ni hojas de estilo aparte no hay nada que pueda faltar en la caché.
    await expect(page.locator("script, link[rel=stylesheet]")).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test("L7-005 dos pasos sin señal quedan en orden, con el viaje, y se envían al volver (UI-03)", async ({ browser }) => {
    const trip = await createOnlyTrip();
    const { context, page } = await openDriver(browser);

    await context.setOffline(true);
    const confirm = page.getByRole("button", { name: "Confirmar acción" });
    await confirm.click();
    const queue = page.getByRole("region", { name: "Acciones pendientes de sincronizar" });
    await expect(queue.getByText(`${trip.reference} · Transición a Conductor confirmado`)).toBeVisible();
    await expect(page.getByLabel("Siguiente acción")).toHaveValue("EN_ROUTE_TO_ORIGIN");
    await confirm.click();
    await expect(queue.getByText(`${trip.reference} · Transición a En ruta al origen`)).toBeVisible();
    await expect(queue.getByText("Pendiente de enviar")).toBeVisible();
    await expect(queue.getByRole("listitem")).toHaveCount(2);

    // Recargar sin señal muestra la copia de solo lectura (ADR-071); lo guardado sobrevive y sale al volver.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sin conexión" })).toBeVisible();
    await context.setOffline(false);
    await page.getByRole("link", { name: "Reintentar" }).click();
    await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status, { timeout: 20_000 }).toBe("EN_ROUTE_TO_ORIGIN");
    expect(await db.tripEvent.count({ where: { tripId: trip.id } })).toBe(2);
    await expect(queue).toBeHidden();
    await context.close();
  });

  test("L7-010 con la sesión vencida la cola lo dice, no se pierde y sale al volver a entrar (COD-08)", async ({ browser }) => {
    const trip = await createOnlyTrip();
    const { context, page } = await openDriver(browser);

    await context.setOffline(true);
    await page.getByRole("button", { name: "Confirmar acción" }).click();
    const queue = page.getByRole("region", { name: "Acciones pendientes de sincronizar" });
    await expect(queue.getByText(`${trip.reference} · Transición a Conductor confirmado`)).toBeVisible();

    await context.clearCookies();
    await context.setOffline(false);
    await expect(queue.getByText("Su sesión caducó. Vuelva a iniciar sesión para continuar.")).toBeVisible({ timeout: 20_000 });
    await queue.getByRole("link", { name: "Iniciar sesión para enviar" }).click();
    await login(page, driverAccount.email, driverAccount.password);
    await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status, { timeout: 20_000 }).toBe("DRIVER_CONFIRMED");
    expect(await db.tripEvent.count({ where: { tripId: trip.id } })).toBe(1);
    await context.close();
  });

  test("L7-011 un segundo toque antes de que llegue la pantalla actualizada avanza el viaje (UI-03, COD-01)", async ({ browser }) => {
    const trip = await createOnlyTrip();
    // Sin service worker para poder retrasar la relectura de la página, como con mala señal.
    const { context, page } = await openDriver(browser, { serviceWorkers: "block" });
    await page.route(
      (url) => url.pathname.endsWith("/driver"),
      async (route) => {
        if (route.request().headers().rsc) await new Promise((resolve) => setTimeout(resolve, 4_000));
        await route.continue();
      },
    );
    const status = async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status;

    const confirm = page.getByRole("button", { name: "Confirmar acción" });
    await confirm.click();
    await expect(page.getByText("Acción confirmada por el servidor: «Conductor confirmado».")).toBeVisible();
    // Sin esperar a la pantalla nueva: el botón ya debe ofrecer el paso siguiente.
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect.poll(status).toBe("EN_ROUTE_TO_ORIGIN");
    await context.close();
  });

  test("L7-006 la app instalada entra directo al inicio de cada persona (UI-09)", async ({ browser, page }) => {
    const manifest = await (await page.request.get("/manifest.webmanifest")).json();
    expect(manifest.start_url).toBe("/inicio");
    // La identidad de la app ya instalada no cambia al mover la pantalla de arranque.
    expect(manifest.id).toBe("/login");

    await page.goto("/inicio");
    await expect(page).toHaveURL(/\/login$/);

    const driver = await openDriver(browser);
    await driver.page.goto("/inicio");
    await expect(driver.page).toHaveURL(new RegExp(`/t/${tenant.slug}/driver$`));
    await driver.context.close();
  });

  test("L7-007 al salir no quedan fotos ni acciones ya enviadas; las no enviadas avisan (SEG-09)", async ({ browser }) => {
    const trip = await createOnlyTrip();
    const { context, page } = await openDriver(browser);
    const ownerKey = `${driverAccount.id}::${tenant.id}::${driverId}`;

    await page.getByRole("button", { name: "Confirmar acción" }).click();
    await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status).toBe("DRIVER_CONFIRMED");
    await seedPhoto(page, { ownerKey, tripId: trip.id, status: "FAILED" });

    await page.getByRole("button", { name: "Salir" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("1 foto");
    await dialog.getByRole("button", { name: "Salir descartando" }).click();
    await page.waitForURL("**/login");
    expect(await countRecords(page, "nci-lct-photos", "photos")).toBe(0);
    expect(await countRecords(page, "nci-lct-driver", "commands")).toBe(0);

    // Salida normal, sin nada pendiente: lo ya enviado también se borra.
    await login(page, driverAccount.email, driverAccount.password);
    await page.waitForURL(`**/t/${tenant.slug}/driver`);
    await page.getByRole("button", { name: "Confirmar acción" }).click();
    await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status).toBe("EN_ROUTE_TO_ORIGIN");
    await seedPhoto(page, { ownerKey, tripId: trip.id, status: "AVAILABLE" });
    await page.getByRole("button", { name: "Salir" }).click();
    await page.waitForURL("**/login");
    expect(await countRecords(page, "nci-lct-photos", "photos")).toBe(0);
    expect(await countRecords(page, "nci-lct-driver", "commands")).toBe(0);
    await context.close();
  });

  test("L7-008 una app abierta avisa que hay una versión nueva sin borrar lo escrito (UI-06)", async ({ browser }) => {
    await createOnlyTrip();
    // Sin service worker para poder sustituir la respuesta del servidor.
    const { context, page } = await openDriver(browser, { serviceWorkers: "block" });
    const description = page.getByLabel("Descripción interna de incidencia");
    await description.fill("Texto a medio escribir");

    await expect(page.getByText("Nueva versión disponible")).toBeHidden();
    await page.route("**/api/version", (route) => route.fulfill({ json: { version: "otra-version" } }));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));

    await expect(page.getByText("Nueva versión disponible")).toBeVisible();
    await expect(description).toHaveValue("Texto a medio escribir");
    await page.getByRole("button", { name: "Actualizar" }).click();
    await page.waitForLoadState("load");
    await expect(page.getByRole("button", { name: "Confirmar acción" })).toBeVisible();
    await context.close();
  });

  test("L7-009 un error de la cola de oficina se ve y se puede descartar (COD-07)", async ({ browser }) => {
    await db.driver.create({ data: { tenantId: tenant.id, code: "DR-DUP", name: "Ya existe", license: "LIC-DUP", status: "AVAILABLE" } });
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page, tenant.ops.email, tenant.ops.password);
    await page.goto(`/t/${tenant.slug}/admin/drivers/new`);
    await page.waitForLoadState("networkidle");

    await context.setOffline(true);
    await page.getByLabel("Nombre completo").fill("Conductor Repetido");
    await page.getByLabel("Código").fill("DR-DUP");
    await page.getByLabel("Número de licencia").fill("LIC-9");
    await page.getByRole("button", { name: "Crear conductor" }).click();
    await expect(page.getByText("Guardado localmente")).toBeVisible();
    // Salir con algo sin enviar pregunta, y el aviso se ve entero (no recortado por la cabecera).
    await page.getByRole("button", { name: "Salir" }).click();
    const warning = page.getByRole("dialog").filter({ hasText: "Hay datos sin sincronizar" });
    await expect(warning.getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(warning.getByRole("button", { name: "Salir descartando" })).toBeInViewport({ ratio: 1 });
    await warning.getByRole("button", { name: "Cancelar" }).click();
    await context.setOffline(false);

    await page.getByRole("button", { name: /1 acción rechazada/ }).click();
    const panel = page.getByRole("dialog", { name: "Acciones sin conexión" });
    await expect(panel.getByText("Crear conductor")).toBeVisible();
    await expect(panel.getByText(/Ya existe un registro con ese código/)).toBeVisible();
    await panel.getByRole("button", { name: "Descartar" }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole("button", { name: /rechazada/ })).toBeHidden();
    await context.close();
  });
});
