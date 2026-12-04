import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-047 (Fase 4): periodo de la pantalla Rentabilidad. Tenant descartable con el módulo `finance` encendido (fila
 * ausente = encendido). Un viaje de este mes y otro del mes anterior; el propietario filtra por periodo, el PDF y el
 * CSV respetan el mismo periodo, un valor inválido avisa y cae a todo el historial, y el despachador no entra.
 * Los locators usan `:visible` por la copia oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };

/** Día `day` del mes (relativo al actual, en hora de Panamá) a las 12:00 de Panamá (= 17:00Z). */
function panamaNoon(monthOffset: number, day: number): Date {
  const shifted = new Date(Date.now() - 5 * 3_600_000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + monthOffset, day, 17));
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI-P", name: "Cliente Periodo" } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id } });
  for (const [reference, scheduledAt, amount] of [
    ["ZZ-PER-ACTUAL", panamaNoon(0, 1), 1000],
    ["ZZ-PER-ANTERIOR", panamaNoon(-1, 15), 400],
  ] as const) {
    const created = await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: serviceType.id, reference, status: "DELIVERED",
        origin: "Colón", destination: "Balboa", scheduledAt,
      },
    });
    await db.tripFinancialEntry.create({ data: { tenantId: tenant.id, tripId: created.id, kind: "INGRESO", category: "TARIFA_BASE", amount } });
  }
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despachador");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("FIN-PERIOD-001 el periodo filtra la pantalla, el PDF y el CSV; un valor inválido avisa; el despachador no entra", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);

  // Sin periodo: todo el historial, sin aviso.
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  const tripsTable = page.locator('table:visible:has-text("ZZ-PER-")').first();
  await expect(tripsTable).toContainText("ZZ-PER-ACTUAL", { timeout: 60_000 });
  await expect(tripsTable).toContainText("ZZ-PER-ANTERIOR");
  await expect(page.locator('[data-testid="profit-period-label"]:visible')).toContainText("Todo el historial");
  await expect(page.getByText("se muestra todo el historial")).toHaveCount(0);

  // Este mes: solo el viaje actual; el total y los enlaces conservan el periodo.
  await page.goto(`${base}/finance?periodo=mes`, { waitUntil: "domcontentloaded" });
  const monthTable = page.locator('table:visible:has-text("ZZ-PER-")').first();
  await expect(monthTable).toContainText("ZZ-PER-ACTUAL", { timeout: 60_000 });
  await expect(monthTable).not.toContainText("ZZ-PER-ANTERIOR");
  await expect(page.locator('[data-testid="profit-period-label"]:visible')).toContainText("Este mes");
  await expect(page.getByRole("link", { name: "Este mes" }).first()).toHaveAttribute("aria-current", "page");
  await expect(page.locator('a:visible[href*="report.pdf"]').first()).toHaveAttribute("href", /report\.pdf\?periodo=mes$/);
  await expect(page.locator('a:visible[href*="export/finance"]').first()).toHaveAttribute("href", /export\/finance\?periodo=mes$/);

  // Mes anterior: solo el viaje anterior.
  await page.goto(`${base}/finance?periodo=mes_anterior`, { waitUntil: "domcontentloaded" });
  const previousTable = page.locator('table:visible:has-text("ZZ-PER-")').first();
  await expect(previousTable).toContainText("ZZ-PER-ANTERIOR", { timeout: 60_000 });
  await expect(previousTable).not.toContainText("ZZ-PER-ACTUAL");

  // Rango personalizado por el formulario (GET): un día sin viajes muestra el vacío con mensaje de periodo.
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await page.locator('input[name="desde"]:visible').fill("2001-01-01");
  await page.locator('input[name="hasta"]:visible').fill("2001-01-31");
  await page.getByRole("button", { name: "Aplicar rango" }).first().click();
  await expect(page).toHaveURL(/periodo=personalizado&desde=2001-01-01&hasta=2001-01-31/, { timeout: 60_000 });
  await expect(page.getByText("Ningún viaje programado en este periodo").first()).toBeVisible({ timeout: 60_000 });

  // Valores inválidos: aviso y todo el historial; nada se rompe con basura en la URL.
  await page.goto(`${base}/finance?periodo=personalizado&desde=2026-02-31&hasta=hoy`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Escriba las dos fechas del rango").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('table:visible:has-text("ZZ-PER-")').first()).toContainText("ZZ-PER-ANTERIOR");
  const garbage = await page.goto(`${base}/finance?periodo=%27%3B--&desde=%00`, { waitUntil: "domcontentloaded" });
  expect(garbage?.status()).toBe(200);
  await expect(page.getByText("Periodo no reconocido").first()).toBeVisible({ timeout: 60_000 });

  // Móvil: el selector de periodo y el formulario de rango no ensanchan la página.
  await page.goto(`${base}/finance?periodo=mes`, { waitUntil: "domcontentloaded" });
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.locator('[data-testid="profit-period"]:visible')).toBeVisible({ timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1280, height: 800 });

  // CSV: solo el viaje del mes pedido; sin periodo, los dos.
  const csvMonth = await page.request.get(`/api/t/${tenant.slug}/export/finance?periodo=mes`);
  expect(csvMonth.status()).toBe(200);
  const monthText = await csvMonth.text();
  expect(monthText).toContain("ZZ-PER-ACTUAL");
  expect(monthText).not.toContain("ZZ-PER-ANTERIOR");
  const csvAll = await (await page.request.get(`/api/t/${tenant.slug}/export/finance`)).text();
  expect(csvAll).toContain("ZZ-PER-ACTUAL");
  expect(csvAll).toContain("ZZ-PER-ANTERIOR");

  // PDF con periodo válido se genera; con uno inválido se rechaza (no hay dónde avisar), igual que el CSV.
  for (const query of ["?periodo=mes", "?periodo=personalizado&desde=2026-01-01&hasta=2026-01-31"]) {
    const pdf = await page.request.get(`/api/t/${tenant.slug}/finance/report.pdf${query}`);
    expect(pdf.status(), query).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  }
  for (const bad of ["?periodo=%27%3B--", "?periodo=mes_anteriro", "?periodo=personalizado&desde=2026-11-20&hasta=2026-11-10"]) {
    for (const path of [`/api/t/${tenant.slug}/finance/report.pdf${bad}`, `/api/t/${tenant.slug}/export/finance${bad}`]) {
      const rejected = await page.request.get(path);
      expect(rejected.status(), path).toBe(400);
      expect(rejected.headers()["content-type"] ?? "").not.toContain("pdf");
      expect(await rejected.text()).not.toContain("ZZ-PER-ACTUAL");
    }
  }

  // Un despachador no puede abrir Rentabilidad ni sus descargas, con o sin periodo.
  const other = await browser.newContext();
  const page2 = await other.newPage();
  await login(page2, dispatcher.email, dispatcher.password);
  await page2.goto(`${base}/finance?periodo=mes`, { waitUntil: "domcontentloaded" });
  await page2.waitForLoadState("networkidle");
  await expect(page2.locator('[data-testid="profit-period"]')).toHaveCount(0);
  for (const path of [`/api/t/${tenant.slug}/finance/report.pdf?periodo=mes`, `/api/t/${tenant.slug}/export/finance?periodo=mes`]) {
    const blocked = await page2.request.get(path, { maxRedirects: 0 });
    expect(blocked.status(), path).not.toBe(200);
    expect(blocked.headers()["content-type"] ?? "").not.toContain("pdf");
    expect(await blocked.text()).not.toContain("ZZ-PER-ACTUAL");
  }
  await other.close();
});
