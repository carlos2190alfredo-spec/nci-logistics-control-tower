import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { gotoSettled } from "./helpers/streaming";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** Lote 10: contraste, foco, títulos, 404 y teclado. */
const db = new PrismaClient();
const axeSource = readFileSync(createRequire(__filename).resolve("axe-core/axe.min.js"), "utf8");
let tenant: ThrowawayTenant;
let driver: { email: string; password: string };

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-A11Y", name: "Cliente A11y" } });
  const service = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, active: true } });
  const member = await createThrowawayMember(db, tenant, "DRIVER", "conductor");
  driver = member;
  const profile = await db.driver.create({
    data: { tenantId: tenant.id, code: "A11Y-D1", name: "Conductora A11y", license: "LIC-A11Y", userId: member.id },
  });
  await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: customer.id, serviceTypeId: service.id, reference: "A11Y-1", status: "ASSIGNED",
      origin: "Manzanillo International Terminal", destination: "Puerto de Balboa", scheduledAt: new Date(), driverId: profile.id,
    },
  });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

async function seriousViolations(page: Page) {
  // `evaluate` no pasa por la política de scripts de la página, así que no hay que relajar la CSP.
  await page.evaluate(axeSource);
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Array<{ id: string; impact: string; nodes: Array<{ target: string[] }> }> }> } }).axe;
    const result = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] });
    return result.violations
      .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
      .map((violation) => `${violation.id}: ${violation.nodes.slice(0, 3).map((node) => node.target.join(" ")).join(" | ")}`);
  });
}

const OWNER_SCREENS = ["", "/trips", "/requests", "/containers", "/finance", "/history", "/admin", "/admin/security", "/admin/users", "/settings"];

test("A11Y-001: las pantallas principales no tienen violaciones serias", async ({ page }) => {
  test.setTimeout(240_000);
  const found: string[] = [];
  await page.goto("/login");
  found.push(...(await seriousViolations(page)).map((value) => `/login ${value}`));
  await login(page, tenant.owner.email, tenant.owner.password);
  for (const path of OWNER_SCREENS) {
    await gotoSettled(page, `/t/${tenant.slug}${path}`);
    await page.waitForTimeout(600); // las animaciones de entrada atenúan el texto mientras duran
    found.push(...(await seriousViolations(page)).map((value) => `${path || "/panel"} ${value}`));
  }
  expect(found).toEqual([]);
});

test("A11Y-002: la app del conductor tampoco, en un teléfono", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page, driver.email, driver.password);
  await gotoSettled(page, `/t/${tenant.slug}/driver`);
  await page.waitForTimeout(600);
  expect(await seriousViolations(page)).toEqual([]);
});

test("A11Y-006: en un teléfono, el foco no queda debajo de la barra inferior", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await login(page, tenant.owner.email, tenant.owner.password);
  await gotoSettled(page, `/t/${tenant.slug}/trips`);
  await expect(page.getByRole("navigation", { name: "Navegación inferior" })).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom)).not.toBe("auto");
});

test("A11Y-003: cada pantalla tiene su propio título", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  const titles: string[] = [];
  for (const path of OWNER_SCREENS) {
    await gotoSettled(page, `/t/${tenant.slug}${path}`);
    titles.push(await page.title());
  }
  expect(new Set(titles).size, titles.join(" / ")).toBe(OWNER_SCREENS.length);
});

test("A11Y-004: un id roto o inexistente da «Página no encontrada» y vuelve al panel", async ({ page }) => {
  test.setTimeout(180_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  const missing = "00000000-0000-4000-8000-000000000000";
  for (const id of ["abc", missing]) {
    for (const path of ["containers/ID", "hazmat/ID", "admin/drivers/ID/edit", "admin/drivers/ID/schedule", "admin/users/ID/edit", "admin/feedback/ID"]) {
      const url = `/t/${tenant.slug}/${path.replace("ID", id)}`;
      // Sin `gotoSettled`: la frontera que termina en 404 deja su marca en el documento y la espera no acaba.
      await page.goto(url);
      await expect(page.getByRole("heading", { name: "Página no encontrada" }).locator("visible=true"), url).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("link", { name: "Volver al panel" }).locator("visible=true"), url).toHaveAttribute("href", `/t/${tenant.slug}`);
    }
  }
});

test("A11Y-005: Esc cierra el buscador aunque el foco esté en el botón de cerrar", async ({ page }) => {
  await login(page, tenant.owner.email, tenant.owner.password);
  await gotoSettled(page, `/t/${tenant.slug}/trips`);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Cerrar búsqueda" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
