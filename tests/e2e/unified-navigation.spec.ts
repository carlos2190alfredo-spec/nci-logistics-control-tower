import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { createThrowawayMember, createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** ADR-080: un solo menú en el centro de control y en la administración, con lo que cada rol ya puede abrir. */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let dispatcher: { email: string; password: string };

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  dispatcher = await createThrowawayMember(db, tenant, "DISPATCHER", "despacho");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

const sidebar = (page: Page) => page.locator("aside:visible nav").first();
const section = (page: Page, title: string) => sidebar(page).getByText(title, { exact: true });

test("NAV-001 el propietario entra y sale de la administración sin cambiar de menú", async ({ page }) => {
  test.setTimeout(150_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(base);
  await expect(section(page, "Administración")).toBeVisible({ timeout: 60_000 });
  await sidebar(page).getByRole("link", { name: "Usuarios" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/admin/users$`), { timeout: 60_000 });
  // Mismo menú en la pantalla de administración, con la entrada activa a la vista aunque esté abajo.
  const current = sidebar(page).getByRole("link", { name: "Usuarios" });
  await expect(current).toHaveAttribute("aria-current", "page", { timeout: 60_000 });
  await expect(current).toBeInViewport();
  await expect(section(page, "Hoy")).toHaveCount(1);
  await sidebar(page).getByRole("link", { name: "Solicitudes" }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/requests$`), { timeout: 60_000 });
});

test("NAV-002 operaciones ve Inteligencia pero no Administración; el despacho, ninguna", async ({ page }) => {
  test.setTimeout(150_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.ops.email, tenant.ops.password);
  await page.goto(`${base}/admin/recommendations`);
  await expect(section(page, "Inteligencia")).toBeVisible({ timeout: 60_000 });
  await expect(section(page, "Administración")).toHaveCount(0);
  await expect(sidebar(page).getByRole("link", { name: "Usuarios" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Ruta de navegación" }).filter({ visible: true }).getByRole("link", { name: /Admin/ })).toHaveCount(0);

  await page.context().clearCookies();
  await login(page, dispatcher.email, dispatcher.password);
  await page.goto(base);
  await expect(section(page, "Viajes")).toBeVisible({ timeout: 60_000 });
  await expect(section(page, "Administración")).toHaveCount(0);
  await expect(section(page, "Inteligencia")).toHaveCount(0);
  // El permiso no cambió: la URL directa sigue sin abrirse.
  await page.goto(`${base}/admin/users`);
  await expect(page).not.toHaveURL(/\/admin\//);
});
