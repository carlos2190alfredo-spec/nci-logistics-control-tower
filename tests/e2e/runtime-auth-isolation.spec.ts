import { expect, test } from "@playwright/test";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { gotoSettled } from "./helpers/streaming";

const db = new PrismaClient();

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({
    where: { scope: { in: ["mfa.verify", "auth.mfa.verify", "auth.login", "auth.login.fail", "auth.login.ip", "login"] } },
  });
});


const users = {
  platform: ["platform@nci.local", "NCIPlatform2026!"],
  panatruckOwner: ["owner@panatruck.local", "PanatruckOwner2026!"],
  panatruckOperations: ["operaciones@panatruck.local", "Operaciones2026!"],
  panatruckDriver: ["conductor1@panatruck.local", "Conductor2026!"],
  panatruckCustomer: ["cliente@clienteportuario.local", "Cliente2026!"],
  transOwner: ["owner@translogistica.local", "TransLogistica2026!"],
  transCustomer: ["cliente@distribuciones.local", "Distribuciones2026!"],
} as const;

test("platform user can access platform dashboard and logout", async ({ page }) => {
  await login(page, ...users.platform);
  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByRole("heading", { name: "Panel de Plataforma" })).toBeVisible();
  await expect(page.getByRole("table").getByText("Panatruck Demo")).toBeVisible();
  await expect(page.getByRole("table").getByText("TransLogistica Demo")).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("tenant users are isolated by tenant membership", async ({ browser }) => {
  const panContext = await browser.newContext();
  const panPage = await panContext.newPage();
  await login(panPage, ...users.panatruckOwner);
  await expect(panPage).toHaveURL(/\/t\/panatruck-demo$/);
  await expect(panPage.getByRole("heading", { name: "Panatruck Demo" })).toBeVisible();
  await panPage.goto("/t/translogistica-demo");
  await expect(panPage).toHaveURL(/\/login$/);
  await expect(panPage.getByText("TransLogistica Demo - Centro de Control")).toHaveCount(0);
  await panContext.close();

  const transContext = await browser.newContext();
  const transPage = await transContext.newPage();
  await login(transPage, ...users.transOwner);
  await expect(transPage).toHaveURL(/\/t\/translogistica-demo$/);
  await expect(transPage.getByRole("heading", { name: "TransLogistica Demo" })).toBeVisible();
  await transPage.goto("/t/panatruck-demo");
  await expect(transPage).toHaveURL(/\/login$/);
  await expect(transPage.getByText("Cliente Portuario Panama")).toHaveCount(0);
  await transContext.close();
});

test("customer users are routed to their portal and cannot cross tenants", async ({ browser }) => {
  const panContext = await browser.newContext();
  const panPage = await panContext.newPage();
  await login(panPage, ...users.panatruckCustomer);
  await expect(panPage).toHaveURL(/\/t\/panatruck-demo\/portal$/);
  await expect(panPage.getByRole("heading", { name: "Panatruck Demo - Portal Cliente" })).toBeVisible();
  await expect(panPage.getByText("Cliente Portuario Panama")).toBeVisible();
  await expect(panPage.getByText("Aviacion del Istmo")).toHaveCount(0);
  await expect(panPage.getByText("Industrias del Pacifico")).toHaveCount(0);
  await panPage.goto("/t/translogistica-demo/portal");
  await expect(panPage).toHaveURL(/\/login$/);
  await expect(panPage.getByText("Distribuciones Nacionales Demo")).toHaveCount(0);
  await panContext.close();

  const transContext = await browser.newContext();
  const transPage = await transContext.newPage();
  await login(transPage, ...users.transCustomer);
  await expect(transPage).toHaveURL(/\/t\/translogistica-demo\/portal$/);
  await expect(transPage.getByText("Distribuciones Nacionales Demo")).toBeVisible();
  await transPage.goto("/t/panatruck-demo/portal");
  await expect(transPage).toHaveURL(/\/login$/);
  await expect(transPage.getByText("Cliente Portuario Panama")).toHaveCount(0);
  await transContext.close();
});

test("driver sees assigned trips only", async ({ page }) => {
  await login(page, ...users.panatruckDriver);
  await gotoSettled(page, "/t/panatruck-demo/driver");
  await expect(page.getByRole("heading", { name: "Panatruck Demo - App Conductor" })).toBeVisible();
  await expect(page.getByText("PANATRUCK-DEMO-TR-0001")).toBeVisible();
  await expect(page.getByText("PANATRUCK-DEMO-TR-0006")).toBeVisible();
  await expect(page.getByText("PANATRUCK-DEMO-TR-0002")).toHaveCount(0);
});

test("operations dashboard, customer portal, and navigation load", async ({ page }) => {
  await login(page, ...users.panatruckOperations);
  await expect(page).toHaveURL(/\/t\/panatruck-demo$/);
  await expect(page.getByText("Mapa y seguimiento").first()).toBeVisible();
  // Operaciones no es usuario del portal: no se le ofrece el enlace y la ruta directa lo devuelve al inicio.
  await expect(page.getByRole("link", { name: "Portal cliente" })).toHaveCount(0);
  await gotoSettled(page, "/t/panatruck-demo/portal");
  await expect(page).toHaveURL(/\/t\/panatruck-demo$/);
  await expect(page.getByText("Cliente Portuario Panama - CUSTOMER_ADMIN")).toHaveCount(0);
});
