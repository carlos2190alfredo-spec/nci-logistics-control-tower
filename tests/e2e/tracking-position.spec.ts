import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";
import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { deleteMailTo, mailCount, waitForMail } from "./helpers/mailpit";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-043 (seguimiento para el cliente final) y ADR-044 (posición del conductor al cambiar de estado), de
 * punta a punta en un tenant descartable. Ambos módulos nacen APAGADOS: la primera comprobación es que no hay
 * rastro de ellos hasta que se encienden. Locators con `:visible` por la copia oculta del streaming de Next.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { id: string; email: string; password: string };
let customerId: string;
let serviceTypeId: string;
let driverAccount: { id: string; email: string };
const DRIVER_PASSWORD = "Driver-E2E-2026-Pass!";
const BASE_URL = "http://localhost:3000";
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

test.describe.configure({ mode: "serial" });

const setModule = (key: "tracking" | "driver_position", enabled: boolean) =>
  db.tenantFeature.upsert({
    where: { tenantId_key: { tenantId: tenant.id, key: `module.${key}` } },
    update: { enabled },
    create: { tenantId: tenant.id, key: `module.${key}`, enabled },
  });

const createTrip = (reference: string, extra: Record<string, unknown> = {}) =>
  db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customerId, serviceTypeId, reference, status: "ASSIGNED",
      origin: "Colón", destination: "Balboa", scheduledAt: new Date(Date.now() + 3_600_000), ...extra,
    },
  });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  customerId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-TRK", name: "Cliente Seguimiento E2E" } })).id;
  serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, active: true } })).id;
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
  driverAccount = await db.user.create({
    data: { name: "Conductor Seguimiento", email: `driver-${tenant.stamp}@e2e.local`, passwordHash: await argon2.hash(DRIVER_PASSWORD, { type: argon2.argon2id }), emailVerified: true },
  });
  await db.tenantMembership.create({ data: { tenantId: tenant.id, userId: driverAccount.id, role: "DRIVER" } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("TRK-001 enlace de seguimiento: apagado por defecto, se crea, el cliente lo abre sin cuenta, recibe correo y se revoca", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const REFERENCE = `ZZ-TRK-E2E-${tenant.stamp}`;
  const recipient = `cliente-${tenant.stamp}@example.com`;
  await deleteMailTo(recipient);
  const trip = await createTrip(REFERENCE);

  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(`/t/${tenant.slug}/trips`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(REFERENCE).first()).toBeVisible({ timeout: 60_000 });
  // Módulo apagado por defecto: ni panel ni acción disponible.
  await expect(page.getByText("Seguimiento para el cliente final")).toHaveCount(0);

  await setModule("tracking", true);
  await page.goto(`/t/${tenant.slug}/trips`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.locator("summary", { hasText: "Seguimiento para el cliente final" }).locator("visible=true").first().click();

  const form = page.locator('[data-testid="tracking-form"]:visible').first();
  // Un correo que el navegador acepta pero no es entregable (sin dominio completo) lo rechaza el servidor, sin crear nada.
  await form.getByLabel(/Correo del cliente final/).fill("cliente@empresa");
  await form.getByRole("button", { name: "Crear enlace de seguimiento" }).click();
  await expect(page.getByText(/Escriba un solo correo válido/).first()).toBeVisible({ timeout: 30_000 });
  expect(await db.trackingLink.count({ where: { tenantId: tenant.id } })).toBe(0);

  await form.getByLabel(/Correo del cliente final/).fill(recipient);
  await form.getByRole("button", { name: "Crear enlace de seguimiento" }).click();
  const urlBox = page.locator('[data-testid="tracking-url"]:visible').first();
  await expect(urlBox).toBeVisible({ timeout: 30_000 });
  const url = await urlBox.inputValue();
  const token = url.split("/seguimiento/")[1];
  expect(token.length).toBeGreaterThanOrEqual(40);

  // En la base solo queda el hash: el token no se guarda en claro.
  const link = await db.trackingLink.findFirstOrThrow({ where: { tenantId: tenant.id, tripId: trip.id } });
  expect(link.tokenHash).not.toContain(token);
  expect(link.recipientEmail).toBe(recipient);

  // El primer correo lleva el enlace.
  const mail = await waitForMail(recipient);
  expect(mail.subject).toContain(REFERENCE);
  expect(mail.text).toContain(`/seguimiento/${token}`);

  // El cliente final abre el enlace SIN sesión: ve el estado, la ruta y nada interno.
  const anon = await browser.newContext({ baseURL: BASE_URL });
  const publicPage = await anon.newPage();
  const response = await publicPage.goto(url, { waitUntil: "domcontentloaded" });
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  // En desarrollo Next reescribe Cache-Control de las páginas dinámicas; lo esencial es que nunca sea cacheable.
  expect(response?.headers()["cache-control"]).toMatch(/no-store|no-cache/);
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  await expect(publicPage.locator('[data-testid="tracking-status"]:visible')).toContainText("Unidad asignada", { timeout: 60_000 });
  await expect(publicPage.getByText(`Envío ${REFERENCE}`)).toBeVisible();
  await expect(publicPage.getByText("Colón")).toBeVisible();
  const html = await publicPage.content();
  for (const forbidden of ["Conductor Seguimiento", driverAccount.email, "tenant_id", "tripId"]) expect(html).not.toContain(forbidden);

  // Un hito (conductor confirmado) enviado desde el centro de control manda UN correo, sin enlace.
  const before = await mailCount(recipient);
  await page.goto(`/t/${tenant.slug}/trips`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  const advance = page.locator("form:visible", { hasText: "Avance de estado" }).first();
  await advance.getByLabel("Siguiente estado").selectOption("DRIVER_CONFIRMED");
  await advance.getByRole("button", { name: "Avanzar" }).click();
  await expect.poll(() => mailCount(recipient), { timeout: 30_000 }).toBe(before + 1);
  expect((await db.trackingNotification.findMany({ where: { linkId: link.id } })).map((n) => n.toStatus)).toEqual(["DRIVER_CONFIRMED"]);
  // La base guarda el SHA-256 del token y nada más.
  expect(sha256(token)).toBe(link.tokenHash);

  // Revocar: el enlace deja de mostrar nada y la página responde lo mismo que para un token inventado.
  await page.goto(`/t/${tenant.slug}/trips`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.locator("summary", { hasText: "Seguimiento para el cliente final" }).locator("visible=true").first().click();
  await page.locator('[data-testid="tracking-links"]:visible').getByRole("button", { name: "Revocar" }).click();
  await page.locator('[data-testid="tracking-links"]:visible').getByRole("button", { name: "Sí, revocar" }).click();
  // El enlace revocado sale de la lista de vigentes (con su aviso) y queda marcado en la base.
  await expect.poll(async () => (await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).revokedAt !== null, { timeout: 30_000 }).toBe(true);
  await expect(page.locator('[data-testid="tracking-links"]:visible')).toHaveCount(0, { timeout: 30_000 });
  await publicPage.goto(url, { waitUntil: "domcontentloaded" });
  await expect(publicPage.getByText("Enlace no válido o vencido")).toBeVisible({ timeout: 30_000 });
  await publicPage.goto(`${BASE_URL}/seguimiento/${"x".repeat(43)}`, { waitUntil: "domcontentloaded" });
  await expect(publicPage.getByText("Enlace no válido o vencido")).toBeVisible({ timeout: 30_000 });
  await anon.close();

  // Con el módulo apagado, ni siquiera un enlace vigente funciona.
  const second = randomBytes(32).toString("base64url");
  await db.trackingLink.create({
    data: { tenantId: tenant.id, tripId: trip.id, tokenHash: sha256(second), createdById: dispatcher.id, expiresAt: new Date(Date.now() + 86_400_000) },
  });
  await setModule("tracking", false);
  const anon2 = await browser.newContext({ baseURL: BASE_URL });
  const page2 = await anon2.newPage();
  await page2.goto(`/seguimiento/${second}`, { waitUntil: "domcontentloaded" });
  await expect(page2.getByText("Enlace no válido o vencido")).toBeVisible({ timeout: 30_000 });
  await anon2.close();
});

test("TRK-002 el conductor consiente, su posición se guarda al cambiar de estado, el mando la ve y al retirar el consentimiento se borra", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const REFERENCE = `ZZ-POS-E2E-${tenant.stamp}`;
  const driver = await db.driver.create({ data: { tenantId: tenant.id, userId: driverAccount.id, code: "ZZ-POS-1", name: "Conductor Seguimiento", license: "LIC-POS" } });
  const trip = await createTrip(REFERENCE, { driverId: driver.id });

  const driverContext = await browser.newContext({
    baseURL: BASE_URL,
    permissions: ["geolocation"],
    geolocation: { latitude: 8.98, longitude: -79.52, accuracy: 15 },
  });
  const driverPage = await driverContext.newPage();
  await login(driverPage, driverAccount.email, DRIVER_PASSWORD);
  await driverPage.goto(`/t/${tenant.slug}/driver`, { waitUntil: "domcontentloaded" });
  await driverPage.waitForLoadState("networkidle");
  // Módulo apagado por defecto: no hay pantalla de consentimiento.
  await expect(driverPage.locator('[data-testid="location-consent"]')).toHaveCount(0);

  await setModule("driver_position", true);
  await driverPage.goto(`/t/${tenant.slug}/driver`, { waitUntil: "domcontentloaded" });
  await driverPage.waitForLoadState("networkidle");
  const consentCard = driverPage.locator('[data-testid="location-consent"]:visible');
  await expect(consentCard).toContainText("Usted no ha aceptado. Es voluntario.", { timeout: 60_000 });

  // Sin consentimiento, avanzar el viaje NO guarda posición (aunque el teléfono la tenga disponible).
  await driverPage.getByRole("button", { name: "Confirmar acción" }).first().click();
  await expect(driverPage.getByText(/Acción confirmada por el servidor/).first()).toBeVisible({ timeout: 60_000 });
  expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);

  await consentCard.getByRole("button", { name: "Acepto que se registre mi posición" }).click();
  await expect(driverPage.locator('[data-testid="location-consent"]:visible')).toContainText("Usted aceptó registrar su posición", { timeout: 30_000 });
  const consent = await db.driverLocationConsent.findFirstOrThrow({ where: { tenantId: tenant.id, userId: driverAccount.id } });
  expect(consent.revokedAt).toBeNull();

  await driverPage.reload({ waitUntil: "domcontentloaded" });
  await driverPage.waitForLoadState("networkidle");
  await driverPage.getByRole("button", { name: "Confirmar acción" }).first().click();
  await expect(driverPage.getByText(/Acción confirmada por el servidor/).first()).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => db.tripStatusPosition.count({ where: { tripId: trip.id } }), { timeout: 30_000 }).toBe(1);
  const stored = await db.tripStatusPosition.findFirstOrThrow({ where: { tripId: trip.id } });
  expect(stored).toMatchObject({ tenantId: tenant.id, driverId: driver.id, latitude: 8.98, longitude: -79.52 });

  // El mando (propietario) la ve en el viaje; un despachador no tiene acceso a este dato personal.
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`/t/${tenant.slug}/trips`, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.locator("summary", { hasText: "Posición del conductor al cambiar de estado (1)" }).locator("visible=true").first().click();
  await expect(page.locator('[data-testid="driver-positions"]:visible')).toContainText("8.98000, -79.52000", { timeout: 30_000 });

  const dispatcherContext = await browser.newContext({ baseURL: BASE_URL });
  const dispatcherPage = await dispatcherContext.newPage();
  await login(dispatcherPage, dispatcher.email, dispatcher.password);
  await dispatcherPage.goto(`/t/${tenant.slug}/trips`, { waitUntil: "domcontentloaded" });
  await dispatcherPage.waitForLoadState("networkidle");
  await expect(dispatcherPage.getByText(REFERENCE).first()).toBeVisible({ timeout: 60_000 });
  await expect(dispatcherPage.getByText("Posición del conductor al cambiar de estado")).toHaveCount(0);
  await dispatcherContext.close();

  // Retirar el consentimiento borra lo guardado y deja de registrar.
  await driverPage.reload({ waitUntil: "domcontentloaded" });
  await driverPage.waitForLoadState("networkidle");
  await driverPage.locator('[data-testid="location-consent"]:visible').getByRole("button", { name: "Retirar mi consentimiento" }).click();
  await expect(driverPage.getByText(/Se borraron las posiciones guardadas/)).toBeVisible({ timeout: 30_000 });
  expect(await db.tripStatusPosition.count({ where: { tripId: trip.id } })).toBe(0);
  expect((await db.driverLocationConsent.findFirstOrThrow({ where: { tenantId: tenant.id, userId: driverAccount.id } })).revokedAt).not.toBeNull();
  await driverContext.close();
});
