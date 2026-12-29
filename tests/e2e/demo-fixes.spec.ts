import { test, expect, type Locator, type Page } from "@playwright/test";
import { config } from "dotenv";
import sharp from "sharp";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** Arreglos aprobados tras el ensayo de la demostración (ADR-082). */

config({ path: ".env.local" });

const db = new PrismaClient();
const HOUR = 3600 * 1000;
type Account = { id: string; email: string; password: string };
let tenant: ThrowawayTenant;
let foreign: ThrowawayTenant;
let driver: Account;
let otherDriver: Account;
let foreignDriver: Account;
let deliveryTripId: string;
let siteTripId: string;
let unassignedTripId: string;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  await db.tenantFeature.create({ data: { tenantId: tenant.id, key: "module.compliance", enabled: false } });
  driver = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  otherDriver = await createThrowawayMember(db, tenant, "DRIVER", "otro");
  const driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId: driver.id, code: "ZZ-D1", name: "Pedro Sitio", license: "L" } })).id;
  await db.driver.create({ data: { tenantId: tenant.id, userId: otherDriver.id, code: "ZZ-D2", name: "Otra Persona", license: "L" } });
  const vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-V1", plate: `ZZ-${tenant.stamp}`, type: "CAMION" } })).id;
  const customerAccountId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente de arreglos" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  const base = { tenantId: tenant.id, customerAccountId, serviceTypeId, origin: "Puerto de Balboa", destination: "Zona Libre de Colón" };

  deliveryTripId = (await db.trip.create({
    data: { ...base, reference: `ZZ-${tenant.stamp}-ENTREGA`, status: "DELIVERY_IN_PROGRESS", scheduledAt: new Date(Date.now() - HOUR), driverId, vehicleId },
  })).id;
  const request = await db.serviceRequest.create({
    data: {
      ...base,
      reference: `ZZ-${tenant.stamp}-SOL`,
      status: "CONVERTED",
      requestedDate: new Date(),
      cargoDetails: { contact: { name: "Marta Sitio", phone: "6000-1111" } },
      customerNotes: "Entrar por la puerta 2",
      internalNotes: "NOTA-INTERNA-DEL-EQUIPO",
    },
  });
  siteTripId = (await db.trip.create({
    data: {
      ...base,
      reference: `ZZ-${tenant.stamp}-SITIO`,
      status: "DRIVER_CONFIRMED",
      scheduledAt: new Date(Date.now() + HOUR),
      driverId,
      vehicleId,
      serviceRequestId: request.id,
      stops: {
        create: [{ tenantId: tenant.id, type: "DELIVERY", sequence: 1, label: "Bodega de entrega", addressText: "Colón", contactName: "Luis Muelle", instructions: "Preguntar en garita" }],
      },
    },
  })).id;
  unassignedTripId = (await db.trip.create({
    data: { ...base, reference: `ZZ-${tenant.stamp}-LIBRE`, status: "SCHEDULED", scheduledAt: new Date(Date.now() + 48 * HOUR) },
  })).id;

  foreign = await createThrowawayTenant(db);
  foreignDriver = await createThrowawayMember(db, foreign, "DRIVER", "ajeno");
  await db.driver.create({ data: { tenantId: foreign.id, userId: foreignDriver.id, code: "ZZ-D1", name: "Ajeno", license: "L" } });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login", "mfa.verify", "auth.mfa.verify"] } } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  if (foreign) await destroyThrowawayTenant(db, foreign);
  await db.$disconnect();
});

const visible = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"]:visible`);

async function open(page: Page, path: string) {
  await page.goto(`/t/${tenant.slug}${path}`);
  await waitForStreamSettled(page);
}

async function sign(page: Page, pad: Locator) {
  await pad.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await pad.hover({ position: { x: 30, y: 40 } });
  const box = (await pad.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 70, { steps: 8 });
  await page.mouse.move(box.x + 200, box.y + 35, { steps: 8 });
  await page.mouse.up();
}

test("FIX-001 sin foto no se entrega; la foto tomada sin conexión basta al volver y operaciones aprueba", async ({ browser }) => {
  test.setTimeout(180_000);
  const driverPage = await (await browser.newContext()).newPage();
  await login(driverPage, driver.email, driver.password);
  await open(driverPage, "/driver");
  const card = visible(driverPage, `driver-trip-card-${deliveryTripId}`);
  const submit = card.getByRole("button", { name: "Registrar evidencia y firma" });
  const proofs = () => db.proofOfDelivery.count({ where: { tenantId: tenant.id, tripId: deliveryTripId } });

  // El botón se habilita al hidratar: antes de eso un trazo en el recuadro se pierde.
  await expect(submit).toBeEnabled({ timeout: 60_000 });
  await card.getByLabel("Nombre del receptor").fill("Receptora de arreglos");
  await sign(driverPage, card.locator("canvas"));
  await expect(card.locator("input[name='signatureData']")).toHaveValue(/^data:image\/png;base64,/);
  await submit.click();
  await expect(card.locator("form [role='alert']").filter({ hasText: /\S/ })).toContainText(
    "Adjunte una fotografía o documento de evidencia",
    { timeout: 30_000 },
  );
  expect(await proofs()).toBe(0);

  await driverPage.context().setOffline(true);
  const jpeg = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#336699" } }).jpeg().toBuffer();
  await card.locator("input[type='file'][capture='environment']").setInputFiles({ name: "captura.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(card.getByText("Pendiente", { exact: true })).toBeVisible();
  await submit.click();
  // Sin conexión la entrega queda en el teléfono (ADR-093) y no se ofrece registrarla otra vez.
  await expect(card.getByText("Entrega guardada en este teléfono")).toBeVisible({ timeout: 30_000 });
  await expect(submit).toHaveCount(0);
  await expect(driverPage.getByRole("region", { name: "Entregas en este teléfono" })).toContainText("Receptora de arreglos");
  expect(await proofs()).toBe(0);

  // Vuelve la señal: la foto sube y la entrega sale sola.
  await driverPage.context().setOffline(false);
  await expect
    .poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: deliveryTripId } })).status, { timeout: 60_000 })
    .toBe("EVIDENCE_SUBMITTED");
  expect(await db.document.count({ where: { tenantId: tenant.id, tripId: deliveryTripId, proofId: { not: null } } })).toBe(1);
  // Enviada: el formulario desaparece y queda el aviso.
  await expect(card.getByText("Operaciones está revisando su evidencia", { exact: false })).toBeVisible({ timeout: 30_000 });
  await expect(submit).toHaveCount(0);

  const ops = await (await browser.newContext()).newPage();
  await login(ops, tenant.ops.email, tenant.ops.password);
  await open(ops, `/trips?viaje=${deliveryTripId}`);
  await visible(ops, `trip-card-${deliveryTripId}`).getByRole("button", { name: "Aprobar evidencia y generar POD" }).click();
  await expect
    .poll(async () => (await db.proofOfDelivery.findFirstOrThrow({ where: { tripId: deliveryTripId } })).status, { timeout: 60_000 })
    .toBe("APPROVED");

  for (const page of [driverPage, ops]) await page.context().close();
});

test("FIX-002 cada conductor ve el contacto y las instrucciones solo de SU viaje", async ({ browser }) => {
  test.setTimeout(150_000);
  const secrets = ["Marta Sitio", "6000-1111", "Entrar por la puerta 2", "Luis Muelle", "Preguntar en garita"];
  const signedIn = async (account: Account) => {
    const page = await (await browser.newContext()).newPage();
    await login(page, account.email, account.password);
    return page;
  };

  const own = await signedIn(driver);
  await open(own, "/driver");
  const info = visible(own, `driver-site-info-${siteTripId}`);
  for (const text of secrets) await expect(info).toContainText(text);
  await expect(info.getByRole("link", { name: "6000-1111" })).toHaveAttribute("href", "tel:60001111");
  await expect(own.locator("body")).not.toContainText("NOTA-INTERNA-DEL-EQUIPO");

  const sameCompany = await signedIn(otherDriver);
  await open(sameCompany, "/driver");
  const otherCompany = await signedIn(foreignDriver);
  await otherCompany.goto(`/t/${foreign.slug}/driver`);
  await waitForStreamSettled(otherCompany);
  for (const page of [sameCompany, otherCompany]) {
    for (const text of secrets) await expect(page.locator("body")).not.toContainText(text);
  }
  // Tampoco pidiendo la pantalla de la otra empresa.
  await otherCompany.goto(`/t/${tenant.slug}/driver`);
  await otherCompany.waitForLoadState("networkidle");
  for (const text of secrets) await expect(otherCompany.locator("body")).not.toContainText(text);

  for (const page of [own, sameCompany, otherCompany]) await page.context().close();
});

test("FIX-003 la asignación muestra nombres y «Información incompleta» solo sale con Cumplimiento encendido", async ({ page }) => {
  test.setTimeout(150_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await open(page, `/trips?viaje=${unassignedTripId}`);
  const card = visible(page, `trip-card-${unassignedTripId}`);
  await expect(card.locator("select[name='driverId'] option").filter({ hasText: "ZZ-D1 · Pedro Sitio" })).toHaveCount(1);
  await expect(card.locator("select[name='vehicleId'] option").filter({ hasText: `ZZ-V1 · CAMION · ZZ-${tenant.stamp}` })).toHaveCount(1);

  await open(page, `/trips?viaje=${siteTripId}`);
  const assigned = visible(page, `trip-card-${siteTripId}`);
  await expect(assigned).toBeVisible();
  await expect(assigned).not.toContainText("Información incompleta");

  await db.tenantFeature.update({ where: { tenantId_key: { tenantId: tenant.id, key: "module.compliance" } }, data: { enabled: true } });
  await open(page, `/trips?viaje=${siteTripId}`);
  await expect(visible(page, `trip-card-${siteTripId}`)).toContainText("Cumplimiento: Información incompleta");
});

test("FIX-004 la auditoría de la empresa se lee en español, sin códigos ni «tenant»", async ({ page }) => {
  test.setTimeout(120_000);
  await db.auditLog.create({ data: { tenantId: tenant.id, action: "trip.assign", entity: "Trip", actorRole: "OPERATIONS_MANAGER" } });
  await login(page, tenant.owner.email, tenant.owner.password);
  await open(page, "/admin/activity");
  await expect(page.getByRole("cell", { name: "Viaje asignado" }).first()).toBeVisible();
  const main = page.locator("main:visible");
  await expect(main).not.toContainText("trip.assign");
  await expect(main).not.toContainText(/tenant/i);
});
