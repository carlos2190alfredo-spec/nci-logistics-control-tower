import { test, expect, type Locator } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-069: un formulario con el id cambiado en el navegador contesta dentro del propio formulario,
 * no con la pantalla de error genérico.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let tripId: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customerId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente Ids" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  tripId = (await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customerId, serviceTypeId, reference: `ZZ-${tenant.stamp}-ID1`, status: "CONFIRMED",
      origin: "Puerto de Balboa", destination: "Zona Libre de Colón", scheduledAt: new Date(Date.now() + 24 * 3600 * 1000),
    },
  })).id;
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

const tamper = (form: Locator, value: string) =>
  form.locator('input[name="tripId"]').evaluate((input, next) => {
    (input as HTMLInputElement).value = next;
  }, value);

test("IDS-001 un id de viaje cambiado en el navegador se explica en el propio formulario", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await page.goto(`/t/${tenant.slug}/trips`);
  await waitForStreamSettled(page);

  const card = page.locator(`[data-testid="trip-card-${tripId}"]:visible`);
  await card.getByText("Recomendación de conductor").click();
  const button = card.getByRole("button", { name: "Generar recomendación" });
  const form = card.locator("form").filter({ has: page.getByRole("button", { name: "Generar recomendación" }) });
  await expect(button).toBeEnabled();

  for (const value of ["no-es-un-id", "11111111-1111-4111-8111-111111111111"]) {
    await tamper(form, value);
    await button.click();
    await expect(form.getByRole("alert")).toHaveText("El viaje no existe o no pertenece a esta empresa.");
    await expect(card).toBeVisible();
  }
});
