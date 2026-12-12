import { test, expect } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import {
  createThrowawayMember,
  createThrowawayTenant,
  destroyThrowawayTenant,
  type ThrowawayTenant,
} from "./helpers/tenant-factory";

/**
 * ADR-063: montos con centavos en los tres formularios (FIN-01) y anulación auditada de una línea financiera
 * (FIN-02). Tenant descartable. Los locators usan `:visible` por la copia oculta del streaming de Next en desarrollo.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let tripId: string;
let containerId: string;
let dispatcher: { email: string; password: string };
const REFERENCE = "ZZ-MONEY-1";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({
    data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente Dinero" },
  });
  const service = await db.serviceType.findFirstOrThrow({
    where: { tenantId: tenant.id },
  });
  await db.vehicle.create({
    data: {
      tenantId: tenant.id,
      code: "ZZ-VH-MONEY",
      plate: "ZZ-MON",
      type: "Camión",
    },
  });
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customer.id,
      serviceTypeId: service.id,
      reference: REFERENCE,
      status: "DELIVERED",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date(),
    },
  });
  tripId = trip.id;
  const container = await db.container.create({
    data: {
      tenantId: tenant.id,
      reference: "ZZ-CONT-MONEY",
      operationType: "IMPORTACION",
    },
  });
  containerId = container.id;
  dispatcher = await createThrowawayMember(
    db,
    tenant,
    "DISPATCHER",
    "despachador",
  );
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("MONEY-001 45.75 se guarda en rentabilidad, mantenimiento y cargos de contenedor", async ({
  page,
}) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);

  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await page
    .locator("summary:visible", { hasText: "Registrar línea financiera" })
    .click();
  await page
    .getByLabel("Viaje")
    .locator("visible=true")
    .selectOption({ label: REFERENCE });
  await page.getByLabel("Monto").locator("visible=true").fill("45.75");
  await page.getByRole("button", { name: "Registrar línea" }).click();
  await expect
    .poll(
      async () =>
        String(
          (
            await db.tripFinancialEntry.findFirst({
              where: { tenantId: tenant.id },
            })
          )?.amount ?? "",
        ),
      { timeout: 30_000 },
    )
    .toBe("45.75");

  await page.goto(`${base}/maintenance`, { waitUntil: "domcontentloaded" });
  await page
    .locator("summary:visible", { hasText: "Registrar orden de mantenimiento" })
    .click();
  const form = page.locator('[data-testid="maintenance-form"]:visible');
  await form
    .getByRole("combobox", { name: "Activo", exact: true })
    .fill("ZZ-VH-MONEY");
  await form
    .getByRole("textbox", { name: "Descripción" })
    .fill("Cambio de filtro");
  await form.getByRole("spinbutton", { name: "Costo" }).fill("45.75");
  await form.getByRole("button", { name: "Registrar orden" }).click();
  await expect
    .poll(
      async () =>
        String(
          (
            await db.maintenanceOrder.findFirst({
              where: { tenantId: tenant.id },
            })
          )?.cost ?? "",
        ),
      { timeout: 30_000 },
    )
    .toBe("45.75");

  await page.goto(`${base}/containers/${containerId}`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("summary:visible", { hasText: "Registrar cargo" }).click();
  await page.getByLabel("Tarifa por día").locator("visible=true").fill("45.75");
  await page.getByRole("button", { name: "Registrar cargo" }).click();
  await expect
    .poll(
      async () =>
        String(
          (
            await db.containerCharge.findFirst({
              where: { tenantId: tenant.id },
            })
          )?.ratePerDay ?? "",
        ),
      { timeout: 30_000 },
    )
    .toBe("45.75");
});

test("MONEY-002 el propietario anula una línea: deja de sumar y queda quién, cuándo y por qué", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  const base = `/t/${tenant.slug}`;
  await login(page, tenant.owner.email, tenant.owner.password);
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("link", { name: REFERENCE })
    .locator("visible=true")
    .click();
  await expect(page).toHaveURL(new RegExp(`finance/lines\\?viaje=${tripId}`), {
    timeout: 30_000,
  });

  const row = page.locator('[data-testid="finance-line"]:visible');
  await expect(row).toContainText("45.75", { timeout: 60_000 });
  await row.getByLabel("Motivo").fill("Monto mal escrito");
  await row.getByRole("button", { name: "Anular línea" }).click();
  await expect(page.getByText(/Línea anulada/).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(row).toContainText("Anulada");
  await expect(row).toContainText("Monto mal escrito · Propietario E2E");
  await expect(row.getByRole("button", { name: "Anular línea" })).toHaveCount(
    0,
  );

  const entry = await db.tripFinancialEntry.findFirstOrThrow({
    where: { tenantId: tenant.id },
  });
  expect(entry.voidedById).toBe(tenant.owner.id);
  expect(
    await db.auditLog.count({
      where: {
        tenantId: tenant.id,
        action: "finance.entry.void",
        entityId: entry.id,
      },
    }),
  ).toBe(1);

  const api = base.replace("/t/", "/api/t/");
  const csv = await page.request.get(`${api}/export/finance`);
  expect(csv.status()).toBe(200);
  expect(await csv.text()).not.toContain(REFERENCE);
  expect((await page.request.get(`${api}/finance/report.pdf`)).status()).toBe(
    200,
  );
  await page.goto(`${base}/finance`, { waitUntil: "domcontentloaded" });
  await expect(
    page.getByText("Sin datos financieros").locator("visible=true"),
  ).toBeVisible({ timeout: 60_000 });

  const other = await browser.newContext();
  const guest = await other.newPage();
  await login(guest, dispatcher.email, dispatcher.password);
  await guest.goto(`${base}/finance/lines`, { waitUntil: "domcontentloaded" });
  await expect(
    guest.getByRole("heading", { name: "Líneas financieras" }),
  ).toHaveCount(0);
  await other.close();
});
