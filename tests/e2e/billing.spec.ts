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

test("BILL-003 al cerrar un viaje, facturación y rentabilidad dicen la misma cifra en pantalla y en CSV (ADR-081)", async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const base = `/t/${tenant.slug}`;
  const api = base.replace("/t/", "/api/t/");
  const reference = "ZZ-BILL-E2E-2";
  const first = await db.trip.findFirstOrThrow({ where: { id: tripId } });
  const closing = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: first.customerAccountId, serviceTypeId: first.serviceTypeId, reference,
      status: "EVIDENCE_APPROVED", proofReady: true, origin: "Colón", destination: "David", scheduledAt: new Date("2026-12-02T12:00:00Z"),
      proof: { create: { tenantId: tenant.id, receiverName: "Recibe E2E", signatureSvg: "<svg></svg>", status: "APPROVED", approvedAt: new Date() } },
    },
  });
  await login(page, tenant.owner.email, tenant.owner.password);

  // Se cierra desde el centro de control.
  await page.goto(`${base}/trips?viaje=${closing.id}`, { waitUntil: "domcontentloaded" });
  const card = page.locator(`[data-testid="trip-card-${closing.id}"]:visible`);
  await card.locator('select[name="nextStatus"]').selectOption("CLOSED");
  await card.getByRole("button", { name: "Avanzar" }).click();
  await expect.poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: closing.id } })).status, { timeout: 30_000 }).toBe("CLOSED");

  // Recargo registrado después del cierre, desde Rentabilidad.
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await page.locator("summary:visible", { hasText: "Registrar línea financiera" }).click();
  await page.getByLabel("Viaje").locator("visible=true").selectOption({ label: reference });
  await page.getByLabel("Categoría").locator("visible=true").selectOption("RECARGO");
  await page.getByLabel("Monto").locator("visible=true").fill("149.50");
  await page.getByRole("button", { name: "Registrar línea" }).click();
  await expect.poll(() => db.tripFinancialEntry.count({ where: { tripId: closing.id } }), { timeout: 30_000 }).toBe(1);

  const csvRow = async (kind: "billing" | "finance") => {
    const response = await page.request.get(`${api}/export/${kind}`);
    expect(response.status()).toBe(200);
    return (await response.text()).split("\n").find((line) => line.includes(reference)) ?? "";
  };
  const profitRow = page.locator(`[data-testid="profit-trip-${reference}"]:visible`);

  // Antes de marcar: 1,250.50 de tarifa + 149.50 de recargo = 1,400.00 en los dos lados.
  await page.goto(`${base}/finance/billing`, { waitUntil: "domcontentloaded" });
  const ready = page.locator(`[data-testid="billing-ready-${reference}"]:visible`);
  await expect(ready).toContainText("1,400.00", { timeout: 60_000 });
  await expect(ready).toContainText("Base 1,250.50 + recargos 149.50");
  expect(await csvRow("billing")).toContain("1250.50,149.50,1400.00");
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  // Rentabilidad formatea con es-PA y Facturación con coma de miles: se acepta cualquiera de los dos separadores.
  await expect(profitRow).toContainText(/\$1[.,\s]?400[.,]00/, { timeout: 60_000 });
  await expect(profitRow).toContainText("Por facturar");
  expect(await csvRow("finance")).toContain("Por facturar,1400");

  // Marcado: la cifra no cambia y la línea queda protegida.
  await page.goto(`${base}/finance/billing`, { waitUntil: "domcontentloaded" });
  await ready.getByRole("button", { name: "Marcar facturado" }).click();
  await expect(page).toHaveURL(/finance\/billing\?aviso=facturado/, { timeout: 30_000 });
  await expect(page.locator(`[data-testid="billed-${reference}"]:visible`)).toContainText("1,400.00", { timeout: 60_000 });
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await expect(profitRow).toContainText(/\$1[.,\s]?400[.,]00/, { timeout: 60_000 });
  await expect(profitRow).not.toContainText("Por facturar");
  expect(await csvRow("finance")).toContain("Facturado,0");
  await page.goto(`${base}/finance/lines?viaje=${closing.id}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="finance-line"]:visible')).toHaveCount(2, { timeout: 60_000 });
  await expect(page.locator('[data-testid="void-line-form"]:visible')).toHaveCount(0);
});
