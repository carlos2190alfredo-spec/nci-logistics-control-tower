import { randomBytes } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import argon2 from "argon2";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-065 (lote 6): portal e historial sin topes que escondan datos y formularios que no pierden lo escrito.
 * Tenant descartable. Los locators usan `:visible` por la copia oculta del streaming de Next.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let serviceTypeId: string;
/** Credencial efímera del cliente del portal: se genera en cada ejecución y muere con el tenant. */
const portal = { email: "", secret: `${randomBytes(18).toString("base64url")}Aa1!` };
/** El más antiguo de los viajes cerrados: queda fuera de cualquier primera página. */
let oldestTripId: string;
let oldestReference: string;
const CLOSED_TRIPS = 25;
const OPEN_INCIDENTS = 25;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente Portal" } });
  serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "CONTAINER" } })).id;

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
    data: { tenantId: tenant.id, userId: user.id, customerAccountId: customer.id, role: "CUSTOMER_ADMIN" },
  });

  for (let n = 1; n <= CLOSED_TRIPS; n += 1) {
    const reference = `ZZ-${tenant.stamp}-${String(n).padStart(3, "0")}`;
    const when = new Date(Date.UTC(2026, 0, n, 15));
    const trip = await db.trip.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: customer.id,
        serviceTypeId,
        reference,
        status: "CLOSED",
        origin: "Puerto de Balboa",
        destination: "Zona Libre de Colón",
        scheduledAt: when,
        updatedAt: when,
        customerVisibleStatus: "Servicio cerrado",
        proofReady: true,
      },
    });
    const proof = await db.proofOfDelivery.create({
      data: { tenantId: tenant.id, tripId: trip.id, receiverName: "Receptor", signatureSvg: "data:image/png;base64,AA==", status: "APPROVED" },
    });
    await db.document.create({
      data: {
        tenantId: tenant.id,
        customerAccountId: customer.id,
        tripId: trip.id,
        proofId: proof.id,
        filename: `${reference}-pod.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 100,
        bucket: "e2e",
        objectKey: `tenant/${tenant.id}/pod/${reference}.pdf`,
        visibility: "CUSTOMER_VISIBLE",
        uploadedById: tenant.owner.id,
        createdAt: when,
      },
    });
    if (n === 1) {
      oldestTripId = trip.id;
      oldestReference = reference;
    }
  }

  await db.incident.createMany({
    data: Array.from({ length: OPEN_INCIDENTS }, (_, index) => ({
      tenantId: tenant.id,
      customerAccountId: customer.id,
      category: `Novedad ${String(index + 1).padStart(2, "0")}`,
      internalDescription: "Detalle interno",
      customerMessage: "Aviso al cliente",
      visibleToCustomer: true,
      createdAt: new Date(Date.UTC(2026, 0, index + 1, 15)),
    })),
  });
});

test.afterAll(async () => {
  await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

const main = (page: Page) => page.locator("main:visible");

test("PORTAL6-001 el cliente llega a su viaje más antiguo y descarga su POD; los contadores son reales", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, portal.email, portal.secret);
  await page.goto(`/t/${tenant.slug}/portal`);

  await expect(page.getByTestId("portal-count-documents").filter({ visible: true })).toHaveText(String(CLOSED_TRIPS), { timeout: 15_000 });
  await expect(page.getByTestId("portal-count-incidents").filter({ visible: true })).toHaveText(String(OPEN_INCIDENTS));

  // Última página de «Servicios»: ahí está el más antiguo, con su enlace de descarga.
  await page.locator("#servicios").getByRole("link", { name: "Página 3" }).click();
  const link = page.locator(`#servicios a[href="/api/t/${tenant.slug}/proof/${oldestTripId}"]:visible`);
  await expect(link).toBeVisible();
  const response = await page.request.get(`/api/t/${tenant.slug}/proof/${oldestTripId}`, { maxRedirects: 0 });
  expect(response.status()).toBe(303);

  // Documentos e incidencias también se recorren completos, sin mover la página de los servicios.
  await page.locator("#documentos").getByRole("link", { name: "Página 3" }).click();
  await expect(page.locator("#documentos")).toContainText(oldestReference);
  await expect(link).toBeVisible();
  await page.locator("#incidencias").getByRole("link", { name: "Página 4" }).click();
  await expect(page.locator("#incidencias")).toContainText("Novedad 01");
});

test("HIST6-001 operaciones abre el POD de un viaje cerrado antiguo desde el historial y lo encuentra por referencia", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/history`);
  await expect(main(page)).toContainText(`${CLOSED_TRIPS} servicio(s)`);
  await page.getByRole("link", { name: "Página 2" }).click();
  const row = page.getByRole("row", { name: new RegExp(oldestReference) }).filter({ visible: true });
  const pod = row.getByRole("link", { name: /POD/ });
  await expect(pod).toBeVisible();
  const response = await page.request.get((await pod.getAttribute("href"))!, { maxRedirects: 0 });
  expect(response.status()).toBe(303);

  await page.goto(`/t/${tenant.slug}/history?q=${oldestReference}`);
  await expect(main(page)).toContainText("1 servicio(s)");
});

test("INC6-001 la lista de incidencias dice cuántas hay de verdad y permite llegar a todas", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await page.goto(`/t/${tenant.slug}/incidents`);
  await expect(main(page)).toContainText(`${OPEN_INCIDENTS} incidencia(s) abierta(s)`);
  await page.getByRole("link", { name: "Página 2" }).click();
  await expect(main(page)).toContainText("Novedad 01");
});

test("FORM6-001 una solicitud del portal con un dato inválido dice cuál es y conserva lo escrito", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, portal.email, portal.secret);
  await page.goto(`/t/${tenant.slug}/portal`);
  await page.locator('[name="serviceTypeId"]:visible').selectOption(serviceTypeId);
  await page.locator('[name="origin"]:visible').fill("ab");
  await page.locator('[name="destination"]:visible').fill("Bodega Juan Díaz, galera 4");
  await page.locator('[name="requestedDate"]:visible').fill("2027-03-01T09:30");
  await page.getByRole("button", { name: "Crear solicitud" }).click();

  await expect(page.locator('[name="origin"]:visible')).toHaveAttribute("aria-invalid", "true", { timeout: 15_000 });
  await expect(page.locator('[name="origin"]:visible')).toHaveValue("ab");
  await expect(page.locator('[name="destination"]:visible')).toHaveValue("Bodega Juan Díaz, galera 4");
  expect(await db.serviceRequest.count({ where: { tenantId: tenant.id } })).toBe(0);

  await page.locator('[name="origin"]:visible').fill("Puerto de Cristóbal");
  await page.getByRole("button", { name: "Crear solicitud" }).click();
  await expect.poll(() => db.serviceRequest.count({ where: { tenantId: tenant.id } })).toBe(1);
});

test("FORM6-002 una excepción con justificación corta conserva el formulario", async ({ page }) => {
  test.setTimeout(120_000);
  await db.vehicle.create({ data: { tenantId: tenant.id, code: "ZZ-1", plate: "ZZ-EXC-1", type: "Camión" } });
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/compliance`);
  await page.locator("summary:visible", { hasText: "Aprobar excepción" }).click();
  await page.locator('[name="targetKey"]:visible').selectOption("VEHICULO:ZZ-1");
  await page.locator('[name="justification"]:visible').fill("ok");
  await page.getByRole("button", { name: "Aprobar excepción" }).click();

  await expect(page.locator('[name="justification"]:visible')).toHaveAttribute("aria-invalid", "true", { timeout: 15_000 });
  await expect(page.locator('[name="targetKey"]:visible')).toHaveValue("VEHICULO:ZZ-1");
  expect(await db.complianceException.count({ where: { tenantId: tenant.id } })).toBe(0);
});

test("FORM6-003 un contenedor con referencia repetida lo dice y conserva lo escrito", async ({ page }) => {
  test.setTimeout(120_000);
  await db.container.create({ data: { tenantId: tenant.id, reference: "ZZ-CT-DUP", operationType: "IMPORTACION" } });
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/containers`);
  await page.locator("summary:visible", { hasText: /contenedor/i }).first().click();
  await page.locator('[name="reference"]:visible').fill("ZZ-CT-DUP");
  await page.locator('[name="shippingLine"]:visible').fill("Naviera escrita a mano");
  await page.getByRole("button", { name: "Registrar contenedor" }).click();

  await expect(page.locator('[name="reference"]:visible')).toHaveAttribute("aria-invalid", "true", { timeout: 15_000 });
  await expect(page.locator('[name="shippingLine"]:visible')).toHaveValue("Naviera escrita a mano");
  expect(await db.container.count({ where: { tenantId: tenant.id } })).toBe(1);
});

test("CONF6-001 desactivar un usuario pide confirmación y cancelar no cambia nada", async ({ page }) => {
  test.setTimeout(120_000);
  const target = await db.tenantMembership.findFirstOrThrow({ where: { tenantId: tenant.id, userId: tenant.ops.id } });
  const active = async () => (await db.tenantMembership.findUniqueOrThrow({ where: { id: target.id } })).active;
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/admin/users`);
  const row = page.getByRole("row", { name: new RegExp(tenant.ops.email) }).filter({ visible: true });

  await row.getByRole("button", { name: "Desactivar" }).click();
  await row.getByRole("button", { name: "Cancelar" }).click();
  expect(await active()).toBe(true);

  await row.getByRole("button", { name: "Desactivar" }).click();
  await row.getByRole("button", { name: "Sí, desactivar" }).click();
  await expect.poll(active).toBe(false);
  await db.tenantMembership.update({ where: { id: target.id }, data: { active: true } });
});

test("CONF6-002 revocar una excepción pide confirmación", async ({ page }) => {
  test.setTimeout(120_000);
  const exception = await db.complianceException.create({
    data: { tenantId: tenant.id, gate: "COMPLIANCE", scope: "ASSET", targetKey: "VEHICULO:ZZ-REV", justification: "Prueba de revocación", approverId: tenant.owner.id },
  });
  const revokedAt = async () => (await db.complianceException.findUniqueOrThrow({ where: { id: exception.id } })).revokedAt;
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/compliance`);
  const row = page.getByRole("row", { name: /VEHICULO:ZZ-REV/ }).filter({ visible: true });
  await row.getByRole("button", { name: "Revocar" }).click();
  expect(await revokedAt()).toBeNull();
  await row.getByRole("button", { name: "Sí, revocar" }).click();
  await expect.poll(revokedAt).not.toBeNull();
});
