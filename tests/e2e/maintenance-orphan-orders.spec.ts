import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-049 (Fase 4): órdenes antiguas con código libre. Las que no corresponden a la flota se listan con un formulario
 * para corregirlas; las que solo difieren en mayúsculas o espacios NO se listan (la guarda ya las encuentra).
 * Locators con `:visible` por la copia oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-VH-OR", plate: "ZZ-OR-01", type: "Camión" } });
  const base = { tenantId: tenant.id, assetType: "VEHICULO" as const, type: "CORRECTIVO" as const, status: "PROGRAMADO" as const, blocksAsset: true };
  await db.maintenanceOrder.create({ data: { ...base, assetCode: "zz-vh-or ", description: "Otras mayúsculas: no es huérfana" } });
  await db.maintenanceOrder.create({ data: { ...base, assetCode: "ZZ-FANTASMA-OR", description: "Código que no existe" } });
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("MAINT-ORPHAN-001 las órdenes con activo desconocido se listan y se corrigen; las de otras mayúsculas no", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  const card = page.locator('[data-testid="orphan-orders"]:visible');
  await expect(card).toContainText("Órdenes con activo desconocido (1)", { timeout: 60_000 });
  await expect(card).toContainText("ZZ-FANTASMA-OR");
  await expect(card).not.toContainText("Otras mayúsculas");
  await expect(page.locator('[data-testid="orphan-order-row"]:visible')).toHaveCount(1);

  // Un código que sigue sin existir se rechaza y la orden no cambia.
  const row = page.locator('[data-testid="orphan-order-row"]:visible').first();
  await row.locator('input[name="assetCode"]').fill("ZZ-OTRO-FANTASMA");
  await row.getByRole("button", { name: "Corregir código" }).click();
  await expect(page.getByText("No hay ningún vehículo con el código «ZZ-OTRO-FANTASMA»").first()).toBeVisible({ timeout: 60_000 });
  expect(await db.maintenanceOrder.count({ where: { tenantId: tenant.id, assetCode: "ZZ-FANTASMA-OR" } })).toBe(1);

  // Con el código real, la orden se corrige, el aviso desaparece y queda auditado el cambio.
  await row.locator('input[name="assetCode"]').fill("zz-vh-or");
  await row.getByRole("button", { name: "Corregir código" }).click();
  await expect.poll(() => db.maintenanceOrder.count({ where: { tenantId: tenant.id, assetCode: "ZZ-VH-OR" } }), { timeout: 30_000 }).toBe(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="orphan-orders"]:visible')).toHaveCount(0, { timeout: 60_000 });
  const audit = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "maintenance.fix_code" } });
  expect(JSON.stringify(audit.before)).toContain("ZZ-FANTASMA-OR");
  expect(JSON.stringify(audit.after)).toContain("ZZ-VH-OR");
});

test("MAINT-ORPHAN-002 un despachador no ve la página de mantenimiento", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  // Sin acceso: ni la página ni la tarjeta se dibujan (el despachador no gestiona mantenimiento).
  await expect(page.getByRole("heading", { name: /Mantenimiento de flota/ })).toHaveCount(0);
  await expect(page.locator('[data-testid="orphan-orders"]')).toHaveCount(0);
  await context.close();
});
