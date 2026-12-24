import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { gotoSettled } from "./helpers/streaming";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** Contenedores, carga peligrosa y cumplimiento se ven de 20 en 20 con las cifras de toda la empresa. */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const range = (count: number) => Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, "0"));
  await db.container.createMany({
    data: range(25).map((n) => ({ tenantId: tenant.id, reference: `ZZ-CT-${n}`, operationType: "IMPORTACION" as const })),
  });
  await db.hazmatShipment.createMany({
    data: range(22).map((n) => ({ tenantId: tenant.id, reference: `ZZ-HZ-${n}`, productName: "Diesel" })),
  });
  await db.complianceDocument.createMany({
    data: range(23).map((n) => ({ tenantId: tenant.id, entityType: "VEHICULO" as const, entityId: `ZZ-V-${n}`, documentType: "Placa", name: `Placa ${n}` })),
  });
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login", "mfa.verify", "auth.mfa.verify"] } } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

const pager = (page: Page) => page.getByRole("navigation", { name: "Paginación" }).filter({ visible: true });
const rows = (page: Page, caption: string) => page.getByRole("table", { name: caption }).filter({ visible: true }).locator("tbody tr");

async function walk(page: Page, path: string, caption: string, total: number) {
  await gotoSettled(page, `/t/${tenant.slug}${path}`);
  await expect(rows(page, caption)).toHaveCount(20);
  await expect(pager(page)).toContainText(`1–20 de ${total}`);
  await pager(page).getByRole("link", { name: "Siguiente" }).click();
  await expect(page).toHaveURL(new RegExp(`${path}\\?page=2$`));
  await expect(pager(page)).toContainText(`21–${total} de ${total}`);
  await expect(rows(page, caption)).toHaveCount(total - 20);
  // Una página fuera de rango muestra la última.
  await gotoSettled(page, `/t/${tenant.slug}${path}?page=99`);
  await expect(rows(page, caption)).toHaveCount(total - 20);
}

test("LIST-001 los tres listados se recorren de 20 en 20 con el total real", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await walk(page, "/containers", "Contenedores", 25);
  await walk(page, "/hazmat", "Órdenes de carga peligrosa", 22);
  await walk(page, "/compliance", "Documentos de cumplimiento", 23);
  // Las cifras de arriba son de toda la empresa, también en la última página.
  await expect(page.getByText("Sin verificar").filter({ visible: true }).locator("xpath=ancestor::*[p][1]")).toContainText("23");
});

test("LIST-002 el CSV sigue completo aunque el listado vaya por páginas", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  for (const [kind, prefix, total] of [["containers", "ZZ-CT-", 25], ["hazmat", "ZZ-HZ-", 22]] as const) {
    const response = await page.request.get(`/api/t/${tenant.slug}/export/${kind}`);
    expect(response.status()).toBe(200);
    expect((await response.text()).split("\n").filter((line) => line.includes(prefix))).toHaveLength(total);
  }
});
