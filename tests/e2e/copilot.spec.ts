import { expect, test } from "@playwright/test";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { gotoSettled } from "./helpers/streaming";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/** Lote 9: el copiloto muestra lo que genera (INT-03) y la IA externa sigue apagada (ADR-068). */
const db = new PrismaClient();
let tenant: ThrowawayTenant;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  await db.tenantAiSetting.create({ data: { tenantId: tenant.id, enabled: true } });
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("COPILOT-001: el resumen se ve en pantalla, calculado sin enviar datos", async ({ page }) => {
  await login(page, tenant.owner.email, tenant.owner.password);
  await gotoSettled(page, `/t/${tenant.slug}/admin/operations-copilot`);

  await page.getByRole("button", { name: "Generar resumen" }).click();
  await expect(page.getByText("0 viajes activos: 0 sin conductor y 0 con evidencia pendiente.")).toBeVisible();
  await expect(page.getByText("Calculado aquí, sin enviar datos")).toBeVisible();
  await page.getByRole("button", { name: "Resumir incidencias" }).click();
  await expect(page.getByText("0 incidencias en 30 días; 0 de prioridad alta o crítica.")).toBeVisible();
  await expect(page.getByText("IA externa apagada: falta revisión legal")).toBeVisible();

  await gotoSettled(page, `/t/${tenant.slug}/admin/recommendations`);
  await expect(page.getByText("No disponible todavía")).toBeVisible();
  await expect(page.getByRole("button", { name: "Conceder el permiso" })).toHaveCount(0);
});
