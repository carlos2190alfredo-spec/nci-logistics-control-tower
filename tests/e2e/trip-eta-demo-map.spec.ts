import { test, expect } from "@playwright/test";
import argon2 from "argon2";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-058: a una empresa real no se le muestran datos inventados. Un viaje nuevo nace sin hora de llegada
 * hasta que operaciones la escribe, y el mapa simulado («GPS Demo») solo se dibuja en empresas demo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let portalEmail: string;
const PORTAL_PASSWORD = "Portal-E2E-2026-Throwaway!";
const CUSTOMER_NAME = "ZZ Cliente ETA";
const year = new Date().getFullYear() + 1;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db, { isDemo: false });
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-ETA", name: CUSTOMER_NAME } });
  portalEmail = `portal-${tenant.stamp}@e2e.local`;
  const portalUser = await db.user.create({
    data: {
      name: "Portal E2E",
      email: portalEmail,
      passwordHash: await argon2.hash(PORTAL_PASSWORD, { type: argon2.argon2id }),
      emailVerified: true,
    },
  });
  await db.customerMembership.create({
    data: { tenantId: tenant.id, userId: portalUser.id, customerAccountId: customer.id, role: "CUSTOMER_ADMIN" },
  });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("ETA-001 un viaje nuevo no tiene hora de llegada hasta que operaciones la indica", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.ops.email, tenant.ops.password);

  await page.goto(`${base}/trips/new`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.getByRole("combobox", { name: "Cliente", exact: true }).selectOption({ label: CUSTOMER_NAME });
  await page.getByRole("combobox", { name: "Tipo de servicio" }).selectOption({ label: "Carga general" });
  await page.getByRole("combobox", { name: "Origen", exact: true }).fill("Patio ZZ Colón");
  await page.getByRole("combobox", { name: "Destino", exact: true }).fill("Bodega ZZ Panamá");
  await page.getByLabel("Fecha y hora de recogida").fill(`${year}-03-10T08:00`);
  await page.getByRole("button", { name: "Crear viaje" }).click();
  await page.waitForURL(/\/trips\?creado=/, { timeout: 60_000 });

  const trip = await db.trip.findFirstOrThrow({ where: { tenantId: tenant.id } });
  expect(trip.eta).toBeNull();
  const card = page.locator(`[data-testid="trip-card-${trip.id}"]:visible`);
  const shownEta = page.locator(`[data-testid="trip-eta-${trip.id}"]:visible`);
  await expect(shownEta).toHaveText("Sin indicar");

  // Centro de control de una empresa real: sin mapa simulado ni hora inventada.
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("ETA por indicar").locator("visible=true")).toBeVisible();
  await expect(page.getByText("GPS Demo")).toHaveCount(0);
  await expect(page.getByText("Mapa y seguimiento")).toHaveCount(0);

  const portal = await browser.newContext();
  const portalPage = await portal.newPage();
  await login(portalPage, portalEmail, PORTAL_PASSWORD);
  await portalPage.goto(`${base}/portal`, { waitUntil: "domcontentloaded" });
  await expect(portalPage.getByText("Llegada por confirmar").locator("visible=true")).toBeVisible();
  await expect(portalPage.getByText("GPS Demo")).toHaveCount(0);

  // Operaciones la escribe (hora de Panamá).
  await page.goto(`${base}/trips`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await card.locator("summary", { hasText: "Indicar hora de llegada" }).click();
  await card.getByLabel("Hora estimada de llegada").fill(`${year}-03-10T15:30`);
  await card.getByRole("button", { name: "Guardar hora de llegada" }).click();
  await expect(card.getByText("hora de llegada guardada")).toBeVisible({ timeout: 30_000 });
  await expect(shownEta).toContainText("3:30");
  await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).eta?.toISOString()).toBe(
    `${year}-03-10T20:30:00.000Z`,
  );

  await portalPage.reload({ waitUntil: "domcontentloaded" });
  await expect(portalPage.getByText(/^ETA .*3:30/).locator("visible=true")).toBeVisible();

  // Vaciar el campo la quita.
  await card.getByLabel("Hora estimada de llegada").fill("");
  await card.getByRole("button", { name: "Guardar hora de llegada" }).click();
  await expect(shownEta).toHaveText("Sin indicar", { timeout: 30_000 });
  await portal.close();
});

test("ETA-002 el mapa simulado sigue disponible en una empresa demo", async ({ page }) => {
  await db.tenant.update({ where: { id: tenant.id }, data: { isDemo: true } });
  await login(page, tenant.ops.email, tenant.ops.password);
  await page.goto(`/t/${tenant.slug}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Mapa y seguimiento").locator("visible=true").first()).toBeVisible();
  await expect(page.getByText("GPS Demo").locator("visible=true").first()).toBeVisible();
});
