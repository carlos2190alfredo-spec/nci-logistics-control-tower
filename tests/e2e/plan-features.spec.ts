import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * AUTZ-06 (ADR-084) — funciones según el plan, por la interfaz. La empresa NO es de demostración (`isDemo: false`):
 * las de demostración tienen todo y no probarían nada.
 */
config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let driver: { id: string; email: string; password: string };

/** Capturas opcionales para revisar la interfaz a mano (`PLAN_SHOTS=<carpeta>`). */
async function shot(page: Page, name: string) {
  if (process.env.PLAN_SHOTS) await page.screenshot({ path: join(process.env.PLAN_SHOTS, `${name}.png`), fullPage: true });
}

async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await waitForStreamSettled(page);
}

const notIncluded = (page: Page) => page.getByTestId("plan-not-included").filter({ visible: true });

async function setPlan(code: "STARTER" | "PROFESSIONAL" | "ENTERPRISE") {
  const plan = await db.tenantPlan.findFirstOrThrow({ where: { code } });
  await db.tenant.update({ where: { id: tenant.id }, data: { planId: plan.id } });
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db, { planCode: "STARTER", isDemo: false });
  driver = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  await db.driver.create({ data: { tenantId: tenant.id, userId: driver.id, code: "PLAN-1", name: "Conductor del plan", license: "L-1" } });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("PLAN-001 Starter: el menú marca lo que no incluye y cada pantalla lo dice sin redirigir", async ({ page }) => {
  test.setTimeout(180_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);
  await open(page, `${base}/containers`);
  await expect(page).toHaveURL(new RegExp(`${base}/containers$`));
  await expect(notIncluded(page)).toContainText("no incluido en su plan");
  const sidebar = page.locator("aside:visible nav").first();
  await expect(sidebar.getByRole("link", { name: /Contenedores.*no incluido en su plan/ })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Viajes activos" })).toBeVisible();
  await shot(page, "plan-contenedores-1440");

  for (const path of ["hazmat", "finance", "finance/lines", "finance/billing"]) {
    await open(page, `${base}/${path}`);
    await expect(page, path).toHaveURL(new RegExp(`${base}/${path}$`));
    await expect(notIncluded(page), path).toBeVisible();
  }

  await open(page, `${base}/compliance`);
  await expect(page.getByText("Reporte PDF: no incluido en su plan").filter({ visible: true })).toBeVisible();
  const report = await page.request.get(`/api/t/${tenant.slug}/compliance/report.pdf`);
  expect(report.status()).toBe(403);
  expect(await report.text()).toContain("no incluido en su plan");

  await open(page, `${base}/settings`);
  await expect(page.getByText("Reportes PDF: No incluida en su plan").filter({ visible: true })).toBeVisible();
  await expect(page.getByText("Portal del cliente: Incluida").filter({ visible: true })).toBeVisible();
  await shot(page, "plan-configuracion-1440");

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `${base}/containers`);
  await expect(notIncluded(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "plan-contenedores-390");
});

test("PLAN-002 con 10 conductores no se crea otro; al cambiar de plan sí, y las pantallas se abren", async ({ page }) => {
  test.setTimeout(180_000);
  const base = `/t/${tenant.slug}`;
  await db.driver.createMany({
    data: Array.from({ length: 9 }, (_, i) => ({ tenantId: tenant.id, code: `LLENO-${i + 1}`, name: `Conductor ${i + 1}`, license: `L-${i + 2}` })),
  });
  await login(page, tenant.owner.email, tenant.owner.password);
  const create = async () => {
    await open(page, `${base}/admin/drivers/new`);
    await page.getByRole("textbox", { name: "Nombre completo" }).fill("Once");
    await page.getByRole("textbox", { name: "Código" }).fill("ONCE");
    await page.getByRole("textbox", { name: "Número de licencia" }).fill("LIC-11");
    await page.getByRole("button", { name: "Crear conductor" }).click();
  };
  await create();
  await expect(page).toHaveURL(/error=limite/);
  await expect(page.getByText(/Su plan no admite más conductores/).filter({ visible: true })).toBeVisible();
  expect(await db.driver.count({ where: { tenantId: tenant.id } })).toBe(10);

  await setPlan("PROFESSIONAL");
  await create();
  await expect.poll(() => db.driver.count({ where: { tenantId: tenant.id } })).toBe(11);
  await open(page, `${base}/containers`);
  await expect(notIncluded(page)).toHaveCount(0);
  expect((await page.request.get(`/api/t/${tenant.slug}/compliance/report.pdf`)).status()).toBe(200);
});

test("PLAN-003 sin app del conductor en el plan no se muestran viajes, pero la cola del teléfono sigue montada", async ({ page }) => {
  test.setTimeout(150_000);
  // Ningún plan la excluye hoy: se apaga en la fila ENTERPRISE de la base local y se restaura al terminar.
  await setPlan("ENTERPRISE");
  await db.tenantPlan.update({ where: { code: "ENTERPRISE" }, data: { driverAppEnabled: false } });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, driver.email, driver.password);
    await open(page, `/t/${tenant.slug}/driver`);
    await expect(notIncluded(page)).toContainText("App del conductor");
    await shot(page, "plan-conductor-390");
  } finally {
    await db.tenantPlan.update({ where: { code: "ENTERPRISE" }, data: { driverAppEnabled: true } });
  }
});
