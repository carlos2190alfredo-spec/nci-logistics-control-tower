import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-046 (Fase 4): rentabilidad por conductor, vehículo y remolque/chasis con el mantenimiento completado
 * descontado. Tenant descartable con el módulo `finance` encendido (fila ausente = encendido). El propietario ve el
 * margen neto; un despachador no puede abrir Rentabilidad. Los locators usan `:visible` por la copia oculta del
 * streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente E2E" } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id } });
  const vehicle = await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-VH-RENT", plate: "ZZ-RENT", type: "Camión" } });
  const equipment = await db.equipment.create({ data: { tenantId: tenant.id, code: "ZZ-EQ-RENT", type: "Chasis" } });
  const driver = await db.driver.create({ data: { tenantId: tenant.id, code: "ZZ-DRV-RENT", name: "Conductor Rentable", license: "L-RENT" } });
  const created = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: serviceType.id, reference: "ZZ-RENT-1", status: "DELIVERED",
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(), vehicleId: vehicle.id, equipmentId: equipment.id, driverId: driver.id,
    },
  });
  await db.tripFinancialEntry.createMany({
    data: [
      { tenantId: tenant.id, tripId: created.id, kind: "INGRESO", category: "TARIFA_BASE", amount: 2000 },
      { tenantId: tenant.id, tripId: created.id, kind: "COSTO", category: "COMBUSTIBLE", amount: 500 },
    ],
  });
  // Mantenimiento: 300 del vehículo (código en minúsculas, debe unir igual), 200 del remolque; una orden sin completar no cuenta.
  await db.maintenanceOrder.createMany({
    data: [
      { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "zz-vh-rent", type: "CORRECTIVO", status: "COMPLETADO", description: "Frenos", cost: 300, completedAt: new Date() },
      { tenantId: tenant.id, assetType: "EQUIPO", assetCode: "ZZ-EQ-RENT", type: "CORRECTIVO", status: "COMPLETADO", description: "Ejes", cost: 200, completedAt: new Date() },
      { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "ZZ-VH-RENT", type: "PREVENTIVO", status: "PROGRAMADO", description: "Aceite", cost: 999 },
      // Código que no existe en la flota (texto libre): aparece marcado, no se oculta ni se suma a otro activo.
      { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "ZZ-FANTASMA", type: "CORRECTIVO", status: "COMPLETADO", description: "Llantas", cost: 80, completedAt: new Date() },
    ],
  });
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("FIN-ASSET-001 el propietario ve el margen neto por vehículo, remolque y conductor; el despachador no entra", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);

  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  const vehicle = page.locator('[data-testid="profit-vehicle"]:visible');
  await expect(vehicle).toContainText("ZZ-VH-RENT", { timeout: 60_000 });
  const vehicleRow = vehicle.locator('[data-testid="profit-asset-row"]', { hasText: "ZZ-VH-RENT" });
  // Margen de viajes 1,500.00; mantenimiento 300.00 (la orden sin completar no cuenta); neto 1,200.00 (60%).
  await expect(vehicleRow).toContainText("$1,500.00");
  await expect(vehicleRow).toContainText("$300.00");
  await expect(vehicleRow).toContainText("$1,200.00");
  await expect(vehicleRow).toContainText("60%");

  const equipment = page.locator('[data-testid="profit-equipment"]:visible');
  const equipmentRow = equipment.locator('[data-testid="profit-asset-row"]', { hasText: "ZZ-EQ-RENT" });
  await expect(equipmentRow).toContainText("$200.00");
  await expect(equipmentRow).toContainText("$1,300.00");

  // Costo sin activo en la flota: fila marcada, neto negativo con el signo delante del símbolo.
  const ghostRow = vehicle.locator('[data-testid="profit-asset-row"]', { hasText: "ZZ-FANTASMA" });
  await expect(ghostRow.locator('[data-testid="profit-unmatched"]')).toHaveCount(1);
  await expect(ghostRow).toContainText("-$80.00");
  await expect(vehicleRow.locator('[data-testid="profit-unmatched"]')).toHaveCount(0);

  await expect(page.getByRole("heading", { name: /Por conductor/ }).first()).toBeVisible();
  await expect(page.locator('table:visible tbody tr', { hasText: "Conductor Rentable" }).first()).toContainText("$1,500.00");

  // Móvil: las tablas de seis columnas no ensanchan la página.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="profit-vehicle"]:visible')).toContainText("ZZ-VH-RENT", { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1280, height: 800 });

  // El PDF se genera con las tablas nuevas (descarga válida).
  const pdf = await page.request.get(`/api/t/${tenant.slug}/finance/report.pdf`);
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  // Un despachador no puede abrir Rentabilidad.
  const other = await browser.newContext();
  const page2 = await other.newPage();
  await login(page2, dispatcher.email, dispatcher.password);
  await page2.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await page2.waitForLoadState("networkidle");
  await expect(page2.locator('[data-testid="profit-vehicle"]')).toHaveCount(0);
  await expect(page2.getByText("Margen neto")).toHaveCount(0);
  // Tampoco puede descargar el reporte (solo propietario y administrador).
  // Sin seguir redirecciones: un 200 final podría ser otra página y ocultar el resultado real.
  const blocked = await page2.request.get(`/api/t/${tenant.slug}/finance/report.pdf`, { maxRedirects: 0 });
  expect(blocked.status()).not.toBe(200);
  expect(blocked.headers()["content-type"] ?? "").not.toContain("pdf");
  await other.close();
});
