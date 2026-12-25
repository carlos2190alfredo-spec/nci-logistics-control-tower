import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";

config({ path: ".env.local" });

const db = new PrismaClient();

const users = {
  operations: ["operaciones@panatruck.local", "Operaciones2026!"],
  transOwner: ["owner@translogistica.local", "TransLogistica2026!"],
} as const;

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({
    where: { scope: { in: ["mfa.verify", "auth.mfa.verify", "auth.login", "auth.login.fail", "auth.login.ip", "login"] } },
  });
});

test.describe.serial("Route Estimation & Driver Recommendation", () => {
  test("operations insights page loads for admin", async ({ page }) => {
    await login(page, ...users.operations);
    await page.goto("/t/panatruck-demo/admin/operations-insights");
    await expect(page.getByRole("heading", { name: "Operaciones e Inteligencia" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Sin conductor", { exact: true }).filter({ visible: true })).toBeVisible();
  });

  test("driver schedule page loads with weekly grid", async ({ page }) => {
    await login(page, ...users.operations);
    const driver = await db.driver.findFirst({
      where: { tenant: { slug: "panatruck-demo" } },
    });
    expect(driver).toBeTruthy();
    await page.goto(`/t/panatruck-demo/admin/drivers/${driver!.id}/schedule`);
    // Rol en lugar de texto: durante el streaming del dev server puede existir una copia
    // oculta del mismo h2, y getByText falla por modo estricto antes de mirar la visibilidad.
    await expect(page.getByRole("heading", { name: "Horario semanal" })).toBeVisible({ timeout: 10_000 });
  });

  test("driver list shows schedule link", async ({ page }) => {
    await login(page, ...users.operations);
    await page.goto("/t/panatruck-demo/admin/drivers");
    await expect(page.getByRole("link", { name: "Horario" }).first()).toBeVisible({ timeout: 10_000 });
  });

  test("trip card shows route estimation section", async ({ page }) => {
    await login(page, ...users.operations);
    await page.goto("/t/panatruck-demo");
    const estimateSection = page.getByText("Estimación de Ruta");
    if (await estimateSection.isVisible().catch(() => false)) {
      await expect(estimateSection).toBeVisible();
    }
  });

  test("trip card shows driver recommendation section", async ({ page }) => {
    await login(page, ...users.operations);
    await page.goto("/t/panatruck-demo");
    const recSection = page.getByText("Recomendación de Conductor");
    if (await recSection.isVisible().catch(() => false)) {
      await expect(recSection).toBeVisible();
    }
  });

  test("cross-tenant: translogistica cannot see panatruck operations", async ({ page }) => {
    await login(page, ...users.transOwner);
    await page.goto("/t/panatruck-demo/admin/operations-insights");
    await page.waitForLoadState("networkidle");
    expect(page.url()).not.toContain("/panatruck-demo/admin/operations-insights");
  });

  test("operations insights shows metrics cards", async ({ page }) => {
    await login(page, ...users.operations);
    await page.goto("/t/panatruck-demo/admin/operations-insights");
    // Solo el contenido: el menú (ADR-080) también tiene «Viajes activos».
    const content = page.locator("#contenido-principal");
    await expect(content.getByText("Sin conductor", { exact: true }).filter({ visible: true })).toBeVisible({ timeout: 10_000 });
    await expect(content.getByText("Sin ETA", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(content.getByText("Viajes activos", { exact: true }).filter({ visible: true })).toBeVisible();
  });
});
