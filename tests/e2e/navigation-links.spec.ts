import argon2 from "argon2";
import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-057: botones «Google Maps / Waze» en la app del conductor. El módulo nace apagado; encendido, los lugares
 * que afinan el destino salen SOLO del catálogo del propio tenant. No se abre ningún sitio externo: se comprueban
 * los enlaces.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let other: ThrowawayTenant;
let driverEmail: string;
const DRIVER_PASSWORD = "Driver-E2E-2026-Pass!";

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  other = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-NAV", name: "Cliente Navegación E2E" } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, active: true } });
  driverEmail = `nav-${tenant.stamp}@e2e.local`;
  const user = await db.user.create({
    data: { name: "Conductor Navegación", email: driverEmail, passwordHash: await argon2.hash(DRIVER_PASSWORD, { type: argon2.argon2id }), emailVerified: true },
  });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: user.id, role: "DRIVER" } });
  const driver = await db.driver.create({ data: { tenantId: tenant.id, userId: user.id, code: "ZZ-NAV-1", name: "Conductor Navegación", license: "LIC-NAV" } });

  await db.location.create({ data: { tenantId: tenant.id, name: "Bodega NAV", address: "Dirección propia", latitude: 9.359, longitude: -79.901 } });
  // Otra empresa tiene un lugar con el nombre del destino: sus coordenadas no deben aparecer nunca.
  await db.location.create({ data: { tenantId: other.id, name: "Muelle NAV", address: "Dirección ajena", latitude: 1.11111, longitude: 2.22222 } });

  await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: serviceType.id, driverId: driver.id,
      reference: `ZZ-NAV-E2E-${tenant.stamp}`, status: "ASSIGNED", origin: "bodega nav", destination: "Muelle NAV",
      scheduledAt: new Date(Date.now() + 3_600_000),
    },
  });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  if (other) await destroyThrowawayTenant(db, other);
  await db.$disconnect();
});

test("NAV-001 apagado por defecto; encendido abre la recogida y la entrega sin usar lugares de otra empresa", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, driverEmail, DRIVER_PASSWORD);
  await page.goto(`/t/${tenant.slug}/driver`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(`ZZ-NAV-E2E-${tenant.stamp}`).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-testid="navigation-links"]')).toHaveCount(0);

  await db.tenantFeature.upsert({
    where: { tenantId_key: { tenantId: tenant.id, key: "module.navigation_links" } },
    update: { enabled: true },
    create: { tenantId: tenant.id, key: "module.navigation_links", enabled: true },
  });
  await page.goto(`/t/${tenant.slug}/driver`, { waitUntil: "domcontentloaded" });

  const links = page.locator('[data-testid="navigation-links"]:visible').first();
  await expect(links).toBeVisible({ timeout: 60_000 });
  const pickup = links.getByRole("group", { name: "Ir a la recogida" });
  await expect(pickup.getByRole("link", { name: "Waze" })).toHaveAttribute("href", "https://waze.com/ul?ll=9.359%2C-79.901&navigate=yes");
  await expect(pickup.getByRole("link", { name: "Google Maps" })).toHaveAttribute("href", /destination=9\.359%2C-79\.901/);
  await expect(pickup.getByRole("link", { name: "Waze" })).toHaveAttribute("rel", "noopener noreferrer");

  const delivery = links.getByRole("group", { name: "Ir a la entrega" });
  await expect(delivery.getByRole("link", { name: "Waze" })).toHaveAttribute("href", "https://waze.com/ul?q=Muelle+NAV&navigate=yes");
  expect(await links.innerHTML()).not.toContain("1.11111");
});
