import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-042 (Fase 3): tarifario simple y «Listo para facturar». Corre en un tenant descartable: el módulo
 * `finance` está encendido (fila ausente = encendido) y se prueban la autorización, el monto exacto, el CSV
 * y la marca de facturado. Los locators usan `:visible` por la copia oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let tripId: string;
let serviceName: string;
let ops: { email: string; password: string };
const CUSTOMER = "Cliente Tarifas E2E";
const REFERENCE = "ZZ-BILL-E2E-1";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-TARIFA", name: CUSTOMER } });
  const service = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, active: true }, orderBy: { name: "asc" } });
  serviceName = service.name;
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: service.id, reference: REFERENCE, status: "CLOSED",
      origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-12-01T12:00:00Z"),
    },
  });
  tripId = trip.id;
  ops = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("BILL-001 el propietario define la tarifa, ve el viaje listo, descarga el CSV y lo marca facturado", async ({ page }) => {
  test.setTimeout(180_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`${base}/finance/billing`, { waitUntil: "domcontentloaded" });

  // Cerrado pero sin tarifa: aparece en «sin tarifa», no en «listos».
  await expect(page.locator('[data-testid="billing-missing"]:visible')).toContainText(REFERENCE, { timeout: 60_000 });
  await expect(page.locator(`[data-testid="billing-ready-${REFERENCE}"]:visible`)).toHaveCount(0);

  const form = page.locator('[data-testid="rate-card-form"]:visible');
  // Un monto mal escrito se rechaza con un mensaje claro (y no guarda nada).
  await form.getByLabel("Cliente").selectOption({ label: CUSTOMER });
  await form.getByLabel("Tipo de servicio").selectOption({ label: serviceName });
  await form.getByLabel("Tarifa por viaje").fill("12,50");
  await form.getByRole("button", { name: "Guardar tarifa" }).click();
  await expect(page.getByText(/monto positivo con hasta 2 decimales/).first()).toBeVisible({ timeout: 30_000 });
  expect(await db.rateCard.count({ where: { tenantId: tenant.id } })).toBe(0);

  await form.getByLabel("Tarifa por viaje").fill("1250.50");
  await form.getByRole("button", { name: "Guardar tarifa" }).click();
  await expect(page.getByText(/Tarifa de .* guardada/).first()).toBeVisible({ timeout: 30_000 });
  const saved = await db.rateCard.findFirstOrThrow({ where: { tenantId: tenant.id } });
  expect(saved).toMatchObject({ amountMinor: 125050, currency: "USD", active: true });

  // Ahora el viaje está listo, con monto exacto e ITBMS 7 % referencial redondeado half-up (87.54).
  await page.goto(`${base}/finance/billing`, { waitUntil: "domcontentloaded" });
  const row = page.locator(`[data-testid="billing-ready-${REFERENCE}"]:visible`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText("1,250.50");
  await expect(row).toContainText("87.54");

  // El CSV trae el viaje con montos sin separador de miles.
  const csv = await page.request.get(`${base.replace("/t/", "/api/t/")}/export/billing`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const body = await csv.text();
  expect(body).toContain(REFERENCE);
  expect(body).toContain("1250.50");
  expect(body).toContain("87.54");
  expect(body).toContain("1338.04");

  // Marcar facturado: sale de la lista y queda congelado el monto, con auditoría.
  await row.getByLabel("N.º de factura (opcional)").fill("F-0001");
  await row.getByRole("button", { name: "Marcar facturado" }).click();
  await expect(page).toHaveURL(/finance\/billing\?aviso=facturado/, { timeout: 30_000 });
  await expect(page.getByText(/Viaje marcado como facturado/).first()).toBeVisible({ timeout: 30_000 });
  const mark = await db.tripBillingMark.findUniqueOrThrow({ where: { tripId } });
  expect(mark).toMatchObject({ amountMinor: 125050, currency: "USD", invoiceRef: "F-0001" });
  expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "trip.billing_mark", entityId: tripId } })).toBe(1);
  await page.goto(`${base}/finance/billing`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(`[data-testid="billing-ready-${REFERENCE}"]:visible`)).toHaveCount(0, { timeout: 60_000 });
});

test("BILL-002 quien no tiene permiso de finanzas no ve ni descarga el tarifario", async ({ page }) => {
  test.setTimeout(120_000);
  const base = `/t/${tenant.slug}`;
  await login(page, ops.email, ops.password);
  const sidebar = page.locator("aside nav").first();
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await expect(sidebar.getByRole("link", { name: "Nuevo viaje" })).toBeVisible({ timeout: 60_000 });
  await expect(sidebar.getByRole("link", { name: "Tarifas y facturación" })).toHaveCount(0);
  await page.goto(`${base}/finance/billing`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Tarifas y facturación" })).toHaveCount(0);
  const csv = await page.request.get(`${base.replace("/t/", "/api/t/")}/export/billing`, { maxRedirects: 0 });
  expect([401, 403, 307, 302, 308]).toContain(csv.status());
  // Sin cambios en los datos.
  expect(await db.tripBillingMark.count({ where: { tenantId: tenant.id } })).toBe(1);
});
