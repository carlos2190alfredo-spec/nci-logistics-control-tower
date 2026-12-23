import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";

/**
 * ADR-049 (cierre de lo pendiente): la guarda de asignación bloquea de punta a punta cuando la orden abierta es
 * ANTIGUA (código escrito con otras mayúsculas y espacios, anterior a la validación de ADR-048). Se prueba la ruta
 * real: el vehículo aparece deshabilitado en la lista y, aunque se fuerce la opción desde el navegador, el servidor
 * rechaza la asignación. Al cerrar la orden la asignación vuelve a ser posible.
 * Crea sus propios datos con códigos únicos y los elimina al final.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
const OPERATIONS = ["operaciones@panatruck.local", "Operaciones2026!"] as const;
const CUSTOMER = ["cliente@clienteportuario.local", "Cliente2026!"] as const;
const stamp = Date.now();
const tag = `LG${String(stamp).slice(-7)}`;

const ids = { tenantId: "", slug: "", customerAccountId: "", serviceTypeId: "", vehicleId: "", equipmentId: "", driverId: "", tripId: "", orderId: "" };

test.beforeAll(async () => {
  const membership = await db.tenantMembership.findFirstOrThrow({
    where: { user: { email: OPERATIONS[0] }, active: true },
    include: { tenant: true },
  });
  ids.tenantId = membership.tenantId;
  ids.slug = membership.tenant.slug;
  const customer = await db.customerMembership.findFirstOrThrow({
    where: { user: { email: CUSTOMER[0] }, tenantId: ids.tenantId, active: true },
  });
  ids.customerAccountId = customer.customerAccountId;
  ids.serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: ids.tenantId, active: true } })).id;
  const vehicle = await db.vehicle.create({ data: { tenantId: ids.tenantId, code: `V-${tag}`, plate: `P${tag}`, type: "Tractomula" } });
  const equipment = await db.equipment.create({ data: { tenantId: ids.tenantId, code: `E-${tag}`, type: "Chasis 40" } });
  const driver = await db.driver.create({ data: { tenantId: ids.tenantId, code: `D-${tag}`, name: `Conductor ${tag}`, license: "E2E" } });
  ids.vehicleId = vehicle.id;
  ids.equipmentId = equipment.id;
  ids.driverId = driver.id;
  const trip = await db.trip.create({
    data: {
      tenantId: ids.tenantId,
      customerAccountId: ids.customerAccountId,
      serviceTypeId: ids.serviceTypeId,
      reference: `E2E-${tag}`,
      status: "CONFIRMED",
      origin: `Origen ${tag}`,
      destination: `Destino ${tag}`,
      scheduledAt: new Date(stamp + 61 * 24 * 3600 * 1000),
    },
  });
  ids.tripId = trip.id;
  // Orden ANTIGUA: escrita a mano, minúsculas y espacios, creada directamente en la base (como antes de ADR-048).
  const order = await db.maintenanceOrder.create({
    data: {
      tenantId: ids.tenantId,
      assetType: "VEHICULO",
      assetCode: `  v-${tag.toLowerCase()} `,
      type: "CORRECTIVO",
      status: "EN_PROGRESO",
      blocksAsset: true,
      description: `Orden antigua ${tag}`,
    },
  });
  ids.orderId = order.id;
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  await db.maintenanceOrder.deleteMany({ where: { tenantId: ids.tenantId, description: { contains: tag } } });
  await db.tripAssignment.deleteMany({ where: { driverId: ids.driverId } });
  await db.trip.deleteMany({ where: { id: ids.tripId } });
  await db.driver.deleteMany({ where: { id: ids.driverId } });
  await db.vehicle.deleteMany({ where: { id: ids.vehicleId } });
  await db.equipment.deleteMany({ where: { id: ids.equipmentId } });
  await db.$disconnect();
});

test("MAINT-LEGACY-001 una orden antigua con otras mayúsculas y espacios bloquea la asignación de punta a punta", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, ...OPERATIONS);
  // ADR-069: la lista se pagina; `?viaje=` abre la página donde está este viaje.
  await page.goto(`/t/${ids.slug}/trips?viaje=${ids.tripId}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const card = page.getByTestId(`trip-card-${ids.tripId}`);

  // 1) La lista ya marca el vehículo como en mantenimiento (clave normalizada).
  const option = card.locator(`select[name='vehicleId'] option[value='${ids.vehicleId}']`);
  await expect(option).toBeDisabled();
  await expect(option).toHaveText(/mantenimiento/);

  // 2) Aun forzando la opción desde el navegador, el servidor rechaza y nada cambia.
  await option.evaluate((el) => el.removeAttribute("disabled"));
  await card.getByLabel("Vehículo").selectOption(ids.vehicleId);
  await card.getByLabel("Equipo").selectOption(ids.equipmentId);
  await card.getByLabel("Conductor").selectOption(ids.driverId);
  await card.getByRole("button", { name: "Asignar" }).click();
  await expect(card.getByRole("alert")).toContainText("Mantenimiento bloqueante abierto", { timeout: 30_000 });
  const blocked = await db.trip.findUniqueOrThrow({ where: { id: ids.tripId } });
  expect(blocked.status).toBe("CONFIRMED");
  expect(blocked.vehicleId).toBeNull();

  // 3) Al completar la orden, la asignación procede.
  await db.maintenanceOrder.update({ where: { id: ids.orderId }, data: { status: "COMPLETADO", completedAt: new Date() } });
  await page.goto(`/t/${ids.slug}/trips?viaje=${ids.tripId}`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const card2 = page.getByTestId(`trip-card-${ids.tripId}`);
  await card2.getByLabel("Vehículo").selectOption(ids.vehicleId);
  await card2.getByLabel("Equipo").selectOption(ids.equipmentId);
  await card2.getByLabel("Conductor").selectOption(ids.driverId);
  await card2.getByRole("button", { name: "Asignar" }).click();
  await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: ids.tripId } })).vehicleId, { timeout: 30_000 }).toBe(ids.vehicleId);
});
