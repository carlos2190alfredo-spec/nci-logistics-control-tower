import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { newTenantModuleFeatureRows } from "../../src/lib/modules";
import { login } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-039 (Fase 2): menú único, módulos opcionales por tenant y tablero de despacho por fases.
 * Los módulos se prueban en un tenant descartable (nunca en los demo).
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  // Un tenant nuevo nace con los módulos opcionales apagados.
  await db.tenantFeature.createMany({ data: newTenantModuleFeatureRows().map((row) => ({ ...row, tenantId: tenant.id })) });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("MOD-001 un tenant nuevo no ve los módulos opcionales y el propietario los enciende", async ({ page }) => {
  test.setTimeout(180_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const sidebar = page.locator("aside nav").first();
  await expect(sidebar.getByRole("link", { name: "Nuevo viaje" })).toBeVisible({ timeout: 60_000 });
  for (const section of ["Hoy", "Viajes", "Clientes", "Flota y conductores", "Configuracion"]) {
    await expect(sidebar.getByText(section, { exact: true }).first()).toBeVisible();
  }
  // «Dinero» solo contiene Rentabilidad (módulo apagado): la sección completa desaparece.
  await expect(sidebar.getByText("Dinero", { exact: true })).toHaveCount(0);
  for (const hidden of ["Contenedores", "Combustible / Hazmat", "Mantenimiento", "Cumplimiento", "Rentabilidad"]) {
    await expect(sidebar.getByRole("link", { name: hidden })).toHaveCount(0);
  }

  // La URL directa de un módulo apagado no existe.
  // (con streaming Next ya envió el estado 200: lo que se comprueba es la página 404 que se pinta.)
  await page.goto(`${base}/containers`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Página no encontrada").first()).toBeVisible({ timeout: 60_000 });

  // El propietario enciende Contenedores desde Configuración → Módulos.
  await page.goto(`${base}/settings`, { waitUntil: "domcontentloaded" });
  const card = page.locator("#modulos").first();
  const row = card.locator("li").filter({ hasText: "Contenedores" }).first();
  await expect(row.getByText("Apagado")).toBeVisible({ timeout: 60_000 });
  await row.getByRole("button", { name: "Activar" }).click();
  await expect(row.getByText("Activo")).toBeVisible({ timeout: 30_000 });
  const stored = await db.tenantFeature.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key: "module.containers" } } });
  expect(stored.enabled).toBe(true);

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await expect(page.locator("aside nav").first().getByRole("link", { name: "Contenedores" })).toBeVisible({ timeout: 60_000 });
  await page.goto(`${base}/containers`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: /Contenedores/ }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Página no encontrada")).toHaveCount(0);
});

test("PHASE-001 el tablero de despacho filtra los viajes activos por fase", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, "operaciones@panatruck.local", "Operaciones2026!");
  await page.goto("/t/panatruck-demo/trips", { waitUntil: "domcontentloaded" });
  const tabs = page.getByRole("navigation", { name: "Fases de despacho" }).first();
  await expect(tabs).toBeVisible({ timeout: 60_000 });
  await expect(tabs.getByRole("link", { name: /Todos/ })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: /Por asignar/ }).click();
  await expect(page).toHaveURL(/fase=por_asignar/);
  await expect(page.getByRole("navigation", { name: "Fases de despacho" }).first().getByRole("link", { name: /Por asignar/ })).toHaveAttribute("aria-current", "page");
  // Una fase inventada en la URL se ignora (no se refleja ni rompe la página).
  await page.goto("/t/panatruck-demo/trips?fase=%3Cscript%3E", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("navigation", { name: "Fases de despacho" }).first().getByRole("link", { name: /Todos/ })).toHaveAttribute("aria-current", "page", { timeout: 60_000 });
});

test("PHASE-002 el tablero muestra seis columnas y cada tarjeta lleva a su tarjeta operativa", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, "operaciones@panatruck.local", "Operaciones2026!");
  await page.goto("/t/panatruck-demo/trips?vista=tablero", { waitUntil: "domcontentloaded" });
  // Next (dev) puede dejar una copia oculta del streaming: solo cuenta la visible.
  const board = page.locator('[data-testid="dispatch-board"]:visible');
  await expect(board).toBeVisible({ timeout: 60_000 });
  for (const key of ["por_asignar", "asignado", "en_ruta", "en_entrega", "por_cerrar", "requiere_atencion"]) {
    await expect(page.locator(`[data-testid="board-col-${key}"]:visible`)).toHaveCount(1);
  }
  // El tablero reemplaza a la lista de tarjetas (no se duplican acciones).
  await expect(page.locator('[data-testid^="trip-card-"]:visible')).toHaveCount(0);
  // Cada tarjeta enlaza a la lista filtrada por su fase, anclada en la tarjeta operativa.
  const href = await board.getByRole("link").first().getAttribute("href");
  expect(href).toMatch(/\/trips\?fase=[a-z_]+#trip-[0-9a-f-]+$/);
  await page.goto(href!, { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/trips\?fase=[a-z_]+#trip-/);
  await expect(page.locator('[data-testid^="trip-card-"]:visible').first()).toBeVisible({ timeout: 60_000 });
  // Una vista inventada cae en la lista.
  await page.goto("/t/panatruck-demo/trips?vista=%3Cscript%3E", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("navigation", { name: "Vista de viajes" }).getByRole("link", { name: "Lista" })).toHaveAttribute("aria-current", "page", { timeout: 60_000 });
  await expect(page.locator('[data-testid="dispatch-board"]:visible')).toHaveCount(0);
});
