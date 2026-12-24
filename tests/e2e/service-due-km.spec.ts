import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-053 (Fase 4): aviso por kilometraje. Tenant descartable con el módulo `maintenance` encendido. Una orden
 * preventiva completada declara «próximo servicio a 110 000 km» SIN fecha: sin lectura de odómetro no hay aviso; al
 * registrar la lectura aparece «faltan N km»; una lectura menor exige marcar «corrección»; completar una orden con
 * odómetro actualiza la lectura sola; el Resumen avisa; un despachador no ve nada.
 * Los locators usan `:visible` por la copia oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };
const ASSET = "ZZ-VH-KM";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  await db.vehicle.create({ data: { tenantId: tenant.id, code: ASSET, plate: "ZZ-KM-01", type: "Camión" } });
  await db.maintenanceOrder.create({
    data: {
      tenantId: tenant.id, assetType: "VEHICULO", assetCode: ASSET, type: "PREVENTIVO", status: "COMPLETADO",
      description: "Cambio de aceite", odometerKm: 100_000, nextServiceKm: 110_000, nextServiceAt: null,
      completedAt: new Date(Date.now() - 60 * 86_400_000), createdAt: new Date(Date.now() - 61 * 86_400_000),
    },
  });
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

// La acción escribe la auditoría DESPUÉS de la transacción: se espera la fila concreta, no «la última» en cuanto cambia
// la lectura (con el equipo cargado todavía era la anterior).
async function odometerAudit(path: string, equals: string | boolean) {
  const where = { tenantId: tenant.id, action: "vehicle.odometer", after: { path: [path], equals } };
  await expect.poll(() => db.auditLog.count({ where }), { timeout: 30_000 }).toBe(1);
  return db.auditLog.findFirstOrThrow({ where });
}

const reading = async () => (await db.vehicle.findFirstOrThrow({ where: { tenantId: tenant.id, code: ASSET } })).odometerKm;

test("SVC-KM-001 el aviso por km depende de la lectura del odómetro y se corrige con «corrección»", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  const dueRow = page.locator('[data-testid="service-due-row"]:visible');
  const form = page.locator('[data-testid="odometer-form"]:visible').first();

  // Sin lectura: el km solo es un dato, no hay aviso.
  await expect(page.locator('[data-testid="services-due"]:visible').first()).toBeVisible({ timeout: 60_000 });
  await expect(dueRow).toHaveCount(0);

  // Un vehículo que no existe se rechaza junto al campo y no guarda nada.
  await form.locator('input[name="assetCode"]').fill("ZZ-FANTASMA");
  await form.locator('input[name="km"]').fill("1000");
  await form.getByRole("button", { name: "Registrar odómetro" }).click();
  await expect(page.getByText("No hay ningún vehículo con el código «ZZ-FANTASMA»").first()).toBeVisible({ timeout: 60_000 });
  expect(await reading()).toBeNull();

  // Lectura lejos del servicio (9 000 km faltan): se guarda y sigue sin avisar.
  await form.locator('input[name="assetCode"]').fill("zz-vh-km");
  await form.locator('input[name="km"]').fill("101000");
  await form.getByRole("button", { name: "Registrar odómetro" }).click();
  await expect(page.getByText(/Odómetro de ZZ-VH-KM registrado: 101[.,\s\u00a0]?000 km/).first()).toBeVisible({ timeout: 60_000 });
  expect(await reading()).toBe(101_000);
  await expect(dueRow).toHaveCount(0);

  // Lectura cerca (faltan 500 km, por la placa): aparece el aviso con los km que faltan.
  await form.locator('input[name="assetCode"]').fill("zz-km-01");
  await form.locator('input[name="km"]').fill("109500");
  await form.getByRole("button", { name: "Registrar odómetro" }).click();
  await expect.poll(reading, { timeout: 30_000 }).toBe(109_500);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(dueRow).toHaveCount(1, { timeout: 60_000 });
  await expect(dueRow.first()).toContainText("Faltan 500 km");
  await expect(dueRow.first()).toContainText("Sin fecha prevista");
  await expect(page.locator('[data-testid="odometer-row"]:visible').first()).toContainText(/109[.,\s\u00a0]?500 km/);

  // El Resumen también avisa.
  await page.goto(`/t/${tenant.slug}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(`Servicio por vencer · ${ASSET}`).first()).toBeVisible({ timeout: 60_000 });

  // Bajar la lectura sin «corrección» se rechaza y no cambia nada.
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  await form.locator('input[name="assetCode"]').fill(ASSET);
  await form.locator('input[name="km"]').fill("90000");
  await form.getByRole("button", { name: "Registrar odómetro" }).click();
  await expect(page.getByText(/La última lectura de ZZ-VH-KM es .* marque «Es una corrección»/).first()).toBeVisible({ timeout: 60_000 });
  expect(await reading()).toBe(109_500);

  // Con «corrección» sí baja, y como ahora faltan más de 1 000 km el aviso desaparece. Queda auditado.
  await form.locator('input[name="km"]').fill("90000");
  await form.locator('input[name="correction"]').check();
  await form.getByRole("button", { name: "Registrar odómetro" }).click();
  await expect.poll(reading, { timeout: 30_000 }).toBe(90_000);
  const audit = await odometerAudit("correction", true);
  expect(audit.after).toMatchObject({ odometerKm: 90_000, source: "manual", correction: true });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(dueRow).toHaveCount(0);

  // Pasarse del km marca el servicio como vencido.
  await form.locator('input[name="assetCode"]').fill(ASSET);
  await form.locator('input[name="km"]').fill("110200");
  await form.getByRole("button", { name: "Registrar odómetro" }).click();
  await expect.poll(reading, { timeout: 30_000 }).toBe(110_200);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(dueRow.first()).toContainText("Pasó 200 km del servicio", { timeout: 60_000 });
});

test("SVC-KM-002 completar una orden con odómetro actualiza la lectura del vehículo, sin bajarla", async ({ page, context }) => {
  test.setTimeout(240_000);
  // El servicio vencido por km se cubre con una orden preventiva abierta creada después de la ancla.
  const order = await db.maintenanceOrder.create({
    data: {
      tenantId: tenant.id, assetType: "VEHICULO", assetCode: ` ${ASSET.toLowerCase()} `, type: "PREVENTIVO", status: "EN_PROGRESO",
      description: "Servicio por km", odometerKm: 111_000, blocksAsset: true,
    },
  });
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="service-due-row"]:visible')).toHaveCount(0, { timeout: 60_000 });
  const row = page.locator("tr:visible", { hasText: "Servicio por km" }).first();
  await row.getByRole("button", { name: "Completar" }).click();
  await expect.poll(reading, { timeout: 30_000 }).toBe(111_000);
  const audit = await odometerAudit("orderId", order.id);
  expect(audit.after).toMatchObject({ odometerKm: 111_000, source: "maintenance_order" });
  expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("COMPLETADO");
  // La lectura se fecha con la creación de la orden (cuando se tomó), no con «hoy».
  const stamped = await db.vehicle.findFirstOrThrow({ where: { tenantId: tenant.id, code: ASSET } });
  expect(stamped.odometerAt?.getTime()).toBe(order.createdAt.getTime());

  // Una orden completada con un odómetro MENOR que la lectura no la baja.
  const lower = await db.maintenanceOrder.create({
    data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: ASSET, type: "CORRECTIVO", status: "EN_PROGRESO", description: "Reparación menor", odometerKm: 50_000 },
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("tr:visible", { hasText: "Reparación menor" }).first().getByRole("button", { name: "Completar" }).click();
  await expect.poll(async () => (await db.maintenanceOrder.findUniqueOrThrow({ where: { id: lower.id } })).status, { timeout: 30_000 }).toBe("COMPLETADO");
  expect(await reading()).toBe(111_000);

  // Completar dos veces (pestaña vieja): la segunda no reescribe `completedAt` ni vuelve a subir la lectura.
  const twice = await db.maintenanceOrder.create({
    data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: ASSET, type: "CORRECTIVO", status: "EN_PROGRESO", description: "Orden doble", odometerKm: 120_000 },
  });
  const stale = await context.newPage();
  await page.reload({ waitUntil: "domcontentloaded" });
  await stale.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  const staleButton = stale.locator("tr:visible", { hasText: "Orden doble" }).first().getByRole("button", { name: "Completar" });
  await expect(staleButton).toBeVisible({ timeout: 60_000 });
  await page.locator("tr:visible", { hasText: "Orden doble" }).first().getByRole("button", { name: "Completar" }).click();
  await expect.poll(reading, { timeout: 30_000 }).toBe(120_000);
  const transitions = () => db.auditLog.count({ where: { tenantId: tenant.id, action: "maintenance.transition", entityId: twice.id } });
  await expect.poll(transitions, { timeout: 30_000 }).toBe(1);
  const done = await db.maintenanceOrder.findUniqueOrThrow({ where: { id: twice.id } });
  await db.vehicle.updateMany({ where: { tenantId: tenant.id, code: ASSET }, data: { odometerKm: 100_000 } });
  // `networkidle` se resolvía al instante y las comprobaciones podían correr antes de que llegara el segundo envío.
  const staleResponse = stale.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(`/t/${tenant.slug}/maintenance`), { timeout: 30_000 });
  await staleButton.click();
  // Las cabeceras llevan la redirección de la acción, así que ya terminó de escribir (el cuerpo no se llega a leer).
  expect((await staleResponse).headers()["x-action-redirect"]).toContain("/maintenance");
  const after = await db.maintenanceOrder.findUniqueOrThrow({ where: { id: twice.id } });
  expect(after.completedAt?.getTime()).toBe(done.completedAt?.getTime());
  expect(await reading()).toBe(100_000);
  expect(await transitions()).toBe(1);
});

test("SVC-KM-003 un despachador no ve ni puede registrar el odómetro", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(`/t/${tenant.slug}/maintenance`, { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="odometer-form"]:visible')).toHaveCount(0);
  await expect(page.locator('[data-testid="odometers"]:visible')).toHaveCount(0);
});
