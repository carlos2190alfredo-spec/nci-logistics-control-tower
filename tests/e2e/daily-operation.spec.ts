import { randomBytes } from "node:crypto";
import { test, expect } from "@playwright/test";
import argon2 from "argon2";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { tenantLocalDate, toTenantLocalInput } from "../../src/lib/datetime";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-065 (lote 6): incidencias atendidas, cancelaciones con confirmación, contenedor solo cuando aplica
 * y reprogramación. Tenant descartable. Los locators usan `:visible` por la copia oculta del streaming de Next.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let customerId: string;
let dispatcher: { email: string; password: string };
let driverId: string;
let vehicleId: string;
const serviceTypes: Record<string, string> = {};
/** Credencial efímera del cliente del portal: se genera en cada ejecución y muere con el tenant. */
const portal = { email: "", secret: `${randomBytes(18).toString("base64url")}Aa1!` };
const DAY = 24 * 3600 * 1000;

async function createTrip(suffix: string, daysAhead: number, extra: { driverId?: string; vehicleId?: string } = {}) {
  return db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customerId,
      serviceTypeId: serviceTypes.GENERAL,
      reference: `ZZ-${tenant.stamp}-${suffix}`,
      status: extra.driverId ? "ASSIGNED" : "CONFIRMED",
      origin: "Puerto de Balboa",
      destination: "Zona Libre de Colón",
      scheduledAt: new Date(Date.now() + daysAhead * DAY),
      ...extra,
    },
  });
}

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  customerId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente Portal" } })).id;
  for (const type of await db.serviceType.findMany({ where: { tenantId: tenant.id } })) serviceTypes[type.code] = type.id;
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despacho");
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, code: "ZZ-C1", name: "Conductor ZZ", license: "ZZ-1" } })).id;
  vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-V1", plate: `ZZ-${tenant.stamp}`, type: "Cabezal" } })).id;

  portal.email = `portal-${tenant.stamp}@e2e.local`;
  const user = await db.user.create({
    data: {
      name: "Persona Portal",
      email: portal.email,
      passwordHash: await argon2.hash(portal.secret, { type: argon2.argon2id }),
      emailVerified: true,
    },
  });
  await db.customerMembership.create({
    data: { tenantId: tenant.id, userId: user.id, customerAccountId: customerId, role: "CUSTOMER_ADMIN" },
  });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("INC6-002 una incidencia se atiende y se resuelve con nota interna que el cliente no ve", async ({ page }) => {
  test.setTimeout(120_000);
  const incident = await db.incident.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customerId,
      category: "Retraso en puerto",
      internalDescription: "Fila en la terminal",
      customerMessage: "Hay un retraso en la terminal",
      visibleToCustomer: true,
    },
  });
  const stored = () => db.incident.findUniqueOrThrow({ where: { id: incident.id } });
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(`/t/${tenant.slug}/incidents`);
  const card = page.getByTestId(`incident-card-${incident.id}`).filter({ visible: true });

  await card.getByText("Atender o resolver").click();
  await card.getByLabel("Marcar como").selectOption("IN_PROGRESS");
  await card.getByLabel("Nota interna").fill("Se habló con el patio");
  await card.getByRole("button", { name: "Guardar seguimiento" }).click();
  await expect.poll(async () => (await stored()).status).toBe("IN_PROGRESS");
  await expect(card).toContainText("En atención");

  if (!(await card.getByLabel("Nota interna").isVisible())) await card.getByText("Atender o resolver").click();
  await card.getByLabel("Marcar como").selectOption("RESOLVED");
  await card.getByLabel("Nota interna").fill("Salió con la unidad de relevo");
  await card.getByRole("button", { name: "Guardar seguimiento" }).click();
  await expect.poll(async () => (await stored()).status).toBe("RESOLVED");
  await expect(card).toHaveCount(0);

  await page.getByRole("link", { name: "Resueltas" }).click();
  await expect(card).toContainText("Salió con la unidad de relevo");

  await page.context().clearCookies();
  await login(page, portal.email, portal.secret);
  await page.goto(`/t/${tenant.slug}/portal`);
  const section = page.locator("#incidencias:visible");
  await expect(section).toContainText("Resuelta");
  await expect(page.locator("body")).not.toContainText("unidad de relevo");
});

test("CONF6-003 cancelar un viaje pide confirmación y «Volver» no cambia nada", async ({ page }) => {
  test.setTimeout(120_000);
  const trip = await createTrip("CANCELA", 40);
  const status = async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status;
  await login(page, tenant.ops.email, tenant.ops.password);
  await page.goto(`/t/${tenant.slug}/trips`);
  const card = page.getByTestId(`trip-card-${trip.id}`).filter({ visible: true });
  await card.getByText("Cancelar o registrar excepción").click();
  await card.getByLabel("Acción de excepción").selectOption("CANCELLED");
  await card.getByLabel("Motivo").fill("El cliente canceló la carga");

  await card.getByRole("button", { name: "Aplicar excepción" }).click();
  await card.getByRole("button", { name: "Volver" }).click();
  expect(await status()).toBe("CONFIRMED");

  await card.getByRole("button", { name: "Aplicar excepción" }).click();
  await card.getByRole("button", { name: "Sí, cancelar el servicio" }).click();
  await expect.poll(status).toBe("CANCELLED");
});

test("CONF6-004 el cliente confirma antes de cancelar su solicitud", async ({ page }) => {
  test.setTimeout(120_000);
  const request = await db.serviceRequest.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customerId,
      serviceTypeId: serviceTypes.GENERAL,
      reference: `ZZ-${tenant.stamp}-SOL`,
      origin: "Balboa",
      destination: "Colón",
      requestedDate: new Date(Date.now() + 20 * DAY),
    },
  });
  const status = async () => (await db.serviceRequest.findUniqueOrThrow({ where: { id: request.id } })).status;
  await login(page, portal.email, portal.secret);
  await page.goto(`/t/${tenant.slug}/portal`);
  await page.locator("summary:visible", { hasText: "Cancelar solicitud" }).click();

  await page.getByRole("button", { name: "Cancelar solicitud" }).click();
  expect(await status()).toBe("REQUESTED");
  await page.getByRole("button", { name: "Sí, cancelar la solicitud" }).click();
  await expect.poll(status).toBe("CANCELLED");
});

test("CONT6-001 el portal pide datos de contenedor solo en los servicios que los usan", async ({ page }) => {
  test.setTimeout(120_000);
  const before = await db.serviceRequest.count({ where: { tenantId: tenant.id } });
  await login(page, portal.email, portal.secret);
  await page.goto(`/t/${tenant.slug}/portal`);
  const type = page.locator('[name="serviceTypeId"]:visible');
  const containerNumber = page.locator('[name="containerNumber"]');

  await type.selectOption(serviceTypes.CONTAINER);
  await expect(containerNumber.filter({ visible: true })).toHaveCount(1);
  await type.selectOption(serviceTypes.GENERAL);
  await expect(containerNumber.filter({ visible: true })).toHaveCount(0);

  await page.locator('[name="origin"]:visible').fill("Bodega de Tocumen");
  await page.locator('[name="destination"]:visible').fill("Juan Díaz, galera 4");
  await page.locator('[name="requestedDate"]:visible').fill(`${tenantLocalDate(new Date(Date.now() + 25 * DAY))}T09:30`);
  await page.locator('[name="contactName"]:visible').fill("Marta");
  await page.locator('[name="contactPhone"]:visible').fill("6000-0000");
  await page.getByRole("button", { name: "Crear solicitud" }).click();
  await expect.poll(() => db.serviceRequest.count({ where: { tenantId: tenant.id } })).toBe(before + 1);
  const created = await db.serviceRequest.findFirstOrThrow({ where: { tenantId: tenant.id }, orderBy: { createdAt: "desc" } });
  expect(created.cargoDetails).not.toHaveProperty("container");
});

test("RESC6-001 reprogramar revisa choques, guarda el motivo y el cliente solo ve la fecha nueva", async ({ page }) => {
  test.setTimeout(180_000);
  const trip = await createTrip("MUEVE", 50, { driverId, vehicleId });
  const busy = await createTrip("OCUPA", 60, { driverId });
  const stored = () => db.trip.findUniqueOrThrow({ where: { id: trip.id } });
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(`/t/${tenant.slug}/trips`);
  const card = page.getByTestId(`trip-card-${trip.id}`).filter({ visible: true });
  await card.getByText("Reprogramar", { exact: true }).click();

  // Sobre la hora del otro viaje del mismo conductor: se rechaza y se conserva lo escrito.
  await card.getByLabel("Nueva fecha y hora").fill(toTenantLocalInput(busy.scheduledAt));
  await card.getByLabel("Por qué se reprograma").fill("La nave atracó tarde");
  await card.getByRole("button", { name: "Guardar la fecha nueva" }).click();
  await expect(card.getByRole("alert")).toContainText(busy.reference, { timeout: 30_000 });
  await expect(card.getByLabel("Por qué se reprograma")).toHaveValue("La nave atracó tarde");
  expect((await stored()).scheduledAt.getTime()).toBe(trip.scheduledAt.getTime());

  const free = toTenantLocalInput(new Date(Date.now() + 55 * DAY));
  await card.getByLabel("Nueva fecha y hora").fill(free);
  await card.getByRole("button", { name: "Guardar la fecha nueva" }).click();
  await expect.poll(async () => toTenantLocalInput((await stored()).scheduledAt)).toBe(free);
  expect((await stored()).status).toBe("ASSIGNED");
  const event = await db.tripEvent.findFirstOrThrow({ where: { tripId: trip.id }, orderBy: { createdAt: "desc" } });
  expect(event.reason).toBe("La nave atracó tarde");

  await page.context().clearCookies();
  await login(page, portal.email, portal.secret);
  await page.goto(`/t/${tenant.slug}/portal`);
  await expect(page.locator("#servicios:visible")).toContainText("Servicio reprogramado para el");
  await expect(page.locator("body")).not.toContainText("atracó tarde");
});
