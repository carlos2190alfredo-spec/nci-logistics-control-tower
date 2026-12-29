import { test, expect, type Locator, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** Entrega registrada sin señal que el servidor rechaza al volver: el conductor lo ve y no pierde lo capturado (ADR-093). */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let driver: { id: string; email: string; password: string };
let tripId: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  driver = await createThrowawayMember(db, tenant, "DRIVER", "sin-senal");
  const driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: driver.id, code: "ZZ-SS", name: "Sin Señal", license: "L" } })).id;
  const vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-VS", plate: `SS-${tenant.stamp}`, type: "CAMION" } })).id;
  const customerAccountId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente sin señal" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  tripId = (await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId, serviceTypeId, driverId, vehicleId, reference: `ZZ-${tenant.stamp}-RECHAZO`,
      origin: "Balboa", destination: "Colón", status: "DELIVERY_IN_PROGRESS", scheduledAt: new Date(Date.now() - 3600_000),
    },
  })).id;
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

test("la entrega guardada sobre un viaje cancelado se rechaza, se ve y se puede descartar", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, driver.email, driver.password);
  await page.goto(`/t/${tenant.slug}/driver`);
  await waitForStreamSettled(page);
  const card = page.locator(`[data-testid="driver-trip-card-${tripId}"]:visible`);
  const submit = card.getByRole("button", { name: "Registrar evidencia y firma" });
  await expect(submit).toBeEnabled({ timeout: 60_000 });

  await page.context().setOffline(true);
  await card.getByLabel("Nombre del receptor").fill("Receptora sin señal");
  await card.getByLabel("Fotografía o documento de evidencia").setInputFiles({
    name: "guia.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n"),
  });
  await sign(page, card.locator("canvas"));
  await submit.click();
  await expect(card.getByText("Entrega guardada en este teléfono")).toBeVisible({ timeout: 30_000 });

  await db.trip.update({ where: { id: tripId }, data: { status: "CANCELLED" } });
  await page.context().setOffline(false);

  const panel = page.getByRole("region", { name: "Entregas en este teléfono" });
  await expect(panel).toContainText("No se aceptó", { timeout: 60_000 });
  await expect(panel).toContainText("Cancelado");
  await expect(panel).toContainText("Receptora sin señal");
  expect(await db.proofOfDelivery.count({ where: { tenantId: tenant.id, tripId } })).toBe(0);

  await panel.getByRole("button", { name: "Descartar" }).click();
  await panel.getByRole("button", { name: "Sí, descartar" }).click();
  await expect(panel).toHaveCount(0);
});
