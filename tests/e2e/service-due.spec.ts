import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-045 (Fase 4): «Servicios por vencer». Tenant descartable con el módulo `maintenance` encendido (fila
 * ausente = encendido). El propietario ve el aviso en Mantenimiento y en la bandeja del Resumen; un despachador
 * no ve nada de mantenimiento; planificar la orden preventiva hace desaparecer el aviso.
 * Los locators usan `:visible` por la copia oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };
const ASSET = "ZZ-VH-E2E";

/** «Hoy» como fecha de calendario de Panamá (UTC-5), a medianoche UTC, más `offsetDays`. */
function panamaCalendarDay(offsetDays: number): Date {
  const shifted = new Date(Date.now() - 5 * 3_600_000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + offsetDays));
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  // ADR-048: la orden nueva solo se acepta para un activo que existe en la flota del tenant.
  await db.vehicle.create({ data: { tenantId: tenant.id, code: ASSET, plate: "ZZ-E2E-01", type: "Camión" } });
  await db.maintenanceOrder.create({
    data: {
      tenantId: tenant.id, assetType: "VEHICULO", assetCode: ASSET, type: "PREVENTIVO", status: "COMPLETADO",
      description: "Cambio de aceite y filtros", odometerKm: 120_000, nextServiceKm: 130_000,
      nextServiceAt: panamaCalendarDay(-3), completedAt: new Date(Date.now() - 90 * 86_400_000), createdAt: new Date(Date.now() - 91 * 86_400_000),
    },
  });
  await db.maintenanceOrder.create({
    data: {
      tenantId: tenant.id, assetType: "EQUIPO", assetCode: "ZZ-EQ-E2E", type: "INSPECCION", status: "COMPLETADO",
      description: "Inspección anual", nextServiceAt: panamaCalendarDay(200), completedAt: new Date(Date.now() - 30 * 86_400_000), createdAt: new Date(Date.now() - 31 * 86_400_000),
    },
  });
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("MNT-DUE-001 el propietario ve el servicio vencido, el despachador no, y al programar la orden el aviso desaparece", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);

  await page.goto(`${base}/maintenance`, { waitUntil: "domcontentloaded" });
  const card = page.locator('[data-testid="services-due"]:visible');
  await expect(card).toContainText(ASSET, { timeout: 60_000 });
  await expect(card).toContainText("Venció hace 3 días");
  await expect(card).toContainText("130,000 km");
  // El equipo con servicio lejano (200 días) no aparece.
  await expect(card).not.toContainText("ZZ-EQ-E2E");
  await expect(page.locator('[data-testid="service-due-row"]:visible')).toHaveCount(1);

  // Móvil (375 px): la fila con fecha, km y estado no ensancha la página.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="service-due-row"]:visible')).toHaveCount(1, { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="attention-inbox"]:visible')).toContainText(`Servicio vencido · ${ASSET}`, { timeout: 60_000 });

  // Un despachador no tiene permiso de mantenimiento: ni la página ni el aviso en su Resumen.
  const dispatcherContext = await browser.newContext({ baseURL: "http://localhost:3000" });
  const dispatcherPage = await dispatcherContext.newPage();
  await login(dispatcherPage, dispatcher.email, dispatcher.password);
  await dispatcherPage.goto(base, { waitUntil: "domcontentloaded" });
  // Sin viajes ni avisos la bandeja ni se dibuja: se espera a que el Resumen cargue y se comprueba que no hay aviso de servicio.
  await expect(dispatcherPage.getByText(/Operacion en tiempo real/).first()).toBeVisible({ timeout: 60_000 });
  await expect(dispatcherPage.getByText("Servicio vencido")).toHaveCount(0);
  await dispatcherContext.close();

  // Programar la orden preventiva cubre el servicio: el aviso desaparece.
  await page.goto(`${base}/maintenance`, { waitUntil: "domcontentloaded" });
  await page.locator("summary", { hasText: "Registrar orden de mantenimiento" }).locator("visible=true").first().click();
  const form = page.locator('form:visible:has(input[name="assetCode"])').first();
  await form.locator('input[name="assetCode"]').fill(ASSET);
  await form.locator('textarea[name="description"]').fill("Servicio preventivo programado");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect.poll(() => db.maintenanceOrder.count({ where: { tenantId: tenant.id, assetCode: ASSET, status: "PROGRAMADO" } }), { timeout: 30_000 }).toBe(1);

  await page.goto(`${base}/maintenance`, { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="services-due"]:visible')).toContainText("Ningún servicio vence", { timeout: 60_000 });
  await expect(page.locator('[data-testid="service-due-row"]:visible')).toHaveCount(0);

  // Ciclo completo: al iniciar y completar la orden programada el aviso NO reaparece como vencido.
  const open = await db.maintenanceOrder.findFirstOrThrow({ where: { tenantId: tenant.id, assetCode: ASSET, status: "PROGRAMADO" } });
  const transition = (action: "start" | "complete") =>
    page.locator(`form:visible:has(input[name="orderId"][value="${open.id}"]):has(input[name="action"][value="${action}"])`).first().getByRole("button").click();
  await transition("start");
  await expect.poll(() => db.maintenanceOrder.findUniqueOrThrow({ where: { id: open.id } }).then((o) => o.status), { timeout: 30_000 }).toBe("EN_PROGRESO");
  await page.reload({ waitUntil: "domcontentloaded" });
  await transition("complete");
  await expect.poll(() => db.maintenanceOrder.findUniqueOrThrow({ where: { id: open.id } }).then((o) => o.status), { timeout: 30_000 }).toBe("COMPLETADO");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="services-due"]:visible')).toContainText("Ningún servicio vence", { timeout: 60_000 });
  await expect(page.locator('[data-testid="service-due-row"]:visible')).toHaveCount(0);
});
