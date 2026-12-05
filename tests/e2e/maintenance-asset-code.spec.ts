import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-048 (Fase 4): una orden de mantenimiento solo se acepta para un activo que existe en la flota del tenant.
 * Código desconocido → error junto al campo, lo escrito no se pierde y no se crea nada. Mayúsculas/espacios y la
 * placa se resuelven al código canónico. Un vehículo no sirve como equipo. Un equipo con orden bloqueante no se asigna
 * (la guarda exacta ahora siempre encuentra la orden). Locators con `:visible` por la copia oculta del streaming de Next.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-VH-MA", plate: "ZZ-MA-01", type: "Camión" } });
  await db.equipment.create({ data: { tenantId: tenant.id, code: "ZZ-EQ-MA", type: "Remolque" } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("MAINT-ASSET-001 el código del activo se valida contra la flota y se guarda el canónico", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  await page.locator("summary", { hasText: "Registrar orden de mantenimiento" }).locator("visible=true").first().click();
  const form = page.locator('form:visible:has(input[name="assetCode"])').first();
  const count = (assetCode: string) => db.maintenanceOrder.count({ where: { tenantId: tenant.id, assetCode } });
  const total = () => db.maintenanceOrder.count({ where: { tenantId: tenant.id } });

  // Código que no existe: error junto al campo, lo escrito se conserva y no se crea ninguna orden.
  await form.locator('input[name="assetCode"]').fill("zz-fantasma");
  await form.locator('textarea[name="description"]').fill("Revisión de frenos");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect(page.getByText("No hay ningún vehículo con el código «zz-fantasma»").first()).toBeVisible({ timeout: 60_000 });
  await expect(form.locator('input[name="assetCode"]')).toHaveValue("zz-fantasma");
  await expect(form.locator('textarea[name="description"]')).toHaveValue("Revisión de frenos");
  expect(await total()).toBe(0);

  // Mayúsculas distintas y espacios: se guarda el código canónico de la flota.
  await form.locator('input[name="assetCode"]').fill("  zz-vh-ma ");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect.poll(() => count("ZZ-VH-MA"), { timeout: 30_000 }).toBe(1);
  await expect(page.getByText("Orden registrada para ZZ-VH-MA.").first()).toBeVisible({ timeout: 30_000 });
  expect(await count("zz-vh-ma")).toBe(0);

  // Por placa: se guarda el código del vehículo, no la placa.
  await form.locator('input[name="assetCode"]').fill("zz-ma-01");
  await form.locator('textarea[name="description"]').fill("Cambio de llantas");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect.poll(() => count("ZZ-VH-MA"), { timeout: 30_000 }).toBe(2);
  await expect(page.getByText("se encontró por la placa").first()).toBeVisible({ timeout: 30_000 });
  expect(await count("ZZ-MA-01")).toBe(0);

  // Un vehículo no sirve como equipo: se rechaza.
  // El formulario se reinicia al terminar el envío anterior: se elige el tipo ya reiniciado y se comprueba.
  await form.locator('select[name="assetType"]').selectOption("EQUIPO");
  await expect(form.locator('select[name="assetType"]')).toHaveValue("EQUIPO");
  await form.locator('input[name="assetCode"]').fill("ZZ-VH-MA");
  await form.locator('textarea[name="description"]').fill("Ejes");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect(page.getByText("No hay ningún equipo con el código «ZZ-VH-MA»").first()).toBeVisible({ timeout: 60_000 });
  expect(await total()).toBe(2);

  // Equipo válido, con «Bloquea el equipo» desmarcada: queda sin bloqueo (antes la casilla desmarcada se ignoraba).
  await form.locator('input[name="assetCode"]').fill("zz-eq-ma");
  await form.locator('input[name="blocksAsset"]').uncheck();
  await expect(form.locator('select[name="assetType"]')).toHaveValue("EQUIPO");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect.poll(() => count("ZZ-EQ-MA"), { timeout: 30_000 }).toBe(1);
  const equipmentOrder = await db.maintenanceOrder.findFirstOrThrow({ where: { tenantId: tenant.id, assetCode: "ZZ-EQ-MA" } });
  expect(equipmentOrder.assetType).toBe("EQUIPO");
  expect(equipmentOrder.blocksAsset).toBe(false);
  const vehicleOrder = await db.maintenanceOrder.findFirstOrThrow({ where: { tenantId: tenant.id, assetCode: "ZZ-VH-MA" } });
  expect(vehicleOrder.blocksAsset).toBe(true);

  // Sin el marcador de la casilla (pestaña vieja, cliente directo) la orden queda bloqueante aunque la casilla esté desmarcada.
  await form.locator('input[name="blocksAssetSent"]').evaluate((el) => el.remove());
  await form.locator('select[name="assetType"]').selectOption("VEHICULO");
  await form.locator('input[name="assetCode"]').fill("ZZ-VH-MA");
  await form.locator('textarea[name="description"]').fill("Sin marcador");
  await form.locator('input[name="blocksAsset"]').uncheck();
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect.poll(() => db.maintenanceOrder.count({ where: { tenantId: tenant.id, description: "Sin marcador" } }), { timeout: 30_000 }).toBe(1);
  expect((await db.maintenanceOrder.findFirstOrThrow({ where: { tenantId: tenant.id, description: "Sin marcador" } })).blocksAsset).toBe(true);

  // La auditoría anota lo que se escribió cuando difiere del código canónico.
  const audit = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "maintenance.create" }, orderBy: { createdAt: "asc" } });
  expect(JSON.stringify(audit.after)).toContain("typedAs");
});
