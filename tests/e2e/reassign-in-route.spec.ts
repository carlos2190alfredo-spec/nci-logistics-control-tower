import { randomUUID } from "node:crypto";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { config } from "dotenv";
import sharp from "sharp";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-072: con el viaje en ruta, operaciones cambia el conductor con motivo. El anterior deja de verlo, el nuevo lo ve
 * sin repetir pasos, y lo que el anterior registró antes del cambio (incidente en cola y foto) entra marcado.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
const HOUR = 3600 * 1000;
let tenant: ThrowawayTenant;
let tripId: string;
let reference: string;
const drivers = {} as Record<"ana" | "beto", { email: string; password: string; driverId: string; code: string }>;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  for (const [key, code] of [["ana", "ZZ-ANA"], ["beto", "ZZ-BETO"]] as const) {
    const user = await createThrowawayMember(db, tenant, "DRIVER", key);
    const driver = await db.driver.create({ data: { tenantId: tenant.id, userId: user.id, code, name: code, license: "L" } });
    drivers[key] = { email: user.email, password: user.password, driverId: driver.id, code };
  }
  const vehicle = await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-V1", plate: `ZZ-${tenant.stamp}`, type: "CAMION" } });
  const customerId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente en ruta" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  reference = `ZZ-${tenant.stamp}-RUTA`;
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customerId, serviceTypeId, reference, status: "IN_TRANSIT",
      origin: "Puerto de Balboa", destination: "Zona Libre de Colón", scheduledAt: new Date(Date.now() - 2 * HOUR),
      driverId: drivers.ana.driverId, vehicleId: vehicle.id,
    },
  });
  tripId = trip.id;
  await db.tripAssignment.create({
    data: { tenantId: tenant.id, tripId, vehicleId: vehicle.id, driverId: drivers.ana.driverId, scheduledAt: trip.scheduledAt, createdAt: new Date(Date.now() - 3 * HOUR) },
  });
  await db.tripEvent.create({
    data: { tenantId: tenant.id, tripId, fromStatus: "DRIVER_CONFIRMED", toStatus: "EN_ROUTE_TO_ORIGIN", createdAt: new Date(Date.now() - 2 * HOUR) },
  });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

async function session(browser: Browser, user: { email: string; password: string }): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await login(page, user.email, user.password);
  return page;
}

async function open(page: Page, path: string) {
  await page.goto(`/t/${tenant.slug}${path}`);
  await waitForStreamSettled(page);
}

test("RUTA-001 cambiar el conductor en ruta con motivo y recibir lo que registró antes", async ({ browser }) => {
  test.setTimeout(150_000);
  const ana = await session(browser, drivers.ana);
  await open(ana, "/driver");
  await expect(ana.getByText(reference).filter({ visible: true }).first()).toBeVisible();
  const takenAt = Date.now();
  // Ana se queda sin señal y registra un incidente: queda en la cola de su teléfono.
  await ana.context().setOffline(true);
  await ana.getByLabel("Descripción interna de incidencia").first().fill("Llanta pinchada antes del relevo");
  await ana.getByLabel("Mensaje para el cliente").first().fill("Vamos con retraso");
  await ana.getByRole("button", { name: "Reportar" }).first().click();
  await expect(ana.getByText("Incidencia guardada. Se enviará cuando vuelva la conexión.")).toBeVisible();

  const ops = await session(browser, tenant.ops);
  await open(ops, `/trips?viaje=${tripId}`);
  const card = ops.locator(`[data-testid="trip-card-${tripId}"]:visible`);
  await card.getByText("Cambiar unidad o conductor").click();
  const form = card.locator("form").filter({ has: ops.getByRole("button", { name: "Guardar el cambio" }) });
  await form.getByLabel("Conductor").selectOption(drivers.beto.driverId);
  await form.getByLabel("Por qué se cambia").fill("El conductor se indispuso en la vía");
  await form.getByRole("button", { name: "Guardar el cambio" }).click();
  await expect(card.getByText(`Cambio en ruta: conductor ZZ-ANA → ZZ-BETO.`)).toBeVisible({ timeout: 30_000 });

  // Recupera señal: la cola sale sola y el incidente entra, sin publicarse al cliente.
  await ana.context().setOffline(false);
  await expect.poll(() => db.incident.count({ where: { tenantId: tenant.id, tripId, visibleToCustomer: false } }), { timeout: 60_000 }).toBe(1);
  await open(ana, "/driver");
  await expect(ana.getByText(reference)).toHaveCount(0);
  await open(ops, "/incidents");
  await expect(ops.getByText("Subido tras el cambio").filter({ visible: true })).toBeVisible();
  // ADR-077: su mensaje para el cliente espera revisión, como cualquier mensaje de conductor.
  await expect(ops.getByTestId("customer-message-review").filter({ visible: true }).getByLabel("Mensaje para el cliente")).toHaveValue("Vamos con retraso");

  const beto = await session(browser, drivers.beto);
  await open(beto, "/driver");
  await expect(beto.getByText(reference).filter({ visible: true }).first()).toBeVisible();

  // La entrega ya está enviada cuando el teléfono de Ana recupera señal: la foto entra en esa revisión.
  await db.proofOfDelivery.create({ data: { tenantId: tenant.id, tripId, receiverName: "Recepción ZLC", signatureSvg: "data:," } });

  // Lo que hace ese teléfono: sube la foto con la hora en que la tomó.
  const photo = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#336699" } }).jpeg().toBuffer();
  const upload = await ana.request.post(`/api/t/${tenant.slug}/driver/attachment`, {
    headers: { Origin: new URL(ana.url()).origin },
    multipart: {
      idempotencyKey: randomUUID(),
      tripId,
      capturedAt: String(takenAt),
      deviceNow: String(Date.now()),
      file: { name: "antes-del-cambio.jpg", mimeType: "image/jpeg", buffer: photo },
    },
  });
  expect(upload.status(), await upload.text()).toBe(200);

  await open(ops, `/trips?viaje=${tripId}`);
  await expect(card.getByText("antes-del-cambio.jpg")).toBeVisible();
  await expect(card.getByText("Subida tras el cambio")).toBeVisible();

  for (const page of [ana, ops, beto]) await page.context().close();
});
