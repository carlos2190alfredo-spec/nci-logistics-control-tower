import { randomBytes } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import argon2 from "argon2";
import { config } from "dotenv";
import { PrismaClient, type CustomerRole } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { gotoSettled } from "./helpers/streaming";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-080: búsqueda y barra inferior del portal del cliente. Dos empresas descartables y dos clientes en la primera,
 * todos con viajes hacia el mismo destino. Los locators usan `:visible` por la copia oculta del streaming de Next, y se
 * espera a que termine: mientras queda esa copia, un enlace a `#servicios` puede apuntar a ella y no desplazar.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let other: ThrowawayTenant;
/** Credenciales efímeras: se generan en cada ejecución y mueren con la empresa. */
const secret = `${randomBytes(18).toString("base64url")}Aa1!`;
const emails = { admin: "", viewer: "" };
const DESTINATION = "Almacén Compartido";
const OWN_TRIPS = 12;
let neighborId: string;

async function seedTrips(owner: ThrowawayTenant, customerAccountId: string, mark: string, count: number) {
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: owner.id, code: "CONTAINER" } })).id;
  await db.trip.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      tenantId: owner.id,
      customerAccountId,
      serviceTypeId,
      reference: `ZZ-${mark}-${String(index + 1).padStart(3, "0")}`,
      status: "CLOSED" as const,
      origin: "Puerto de Balboa",
      destination: DESTINATION,
      scheduledAt: new Date(Date.UTC(2026, 0, index + 1, 15)),
    })),
  });
}

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  other = await createThrowawayTenant(db);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente propio" } });
  const neighbor = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-VEC", name: "Cliente vecino" } });
  const stranger = await db.customerAccount.create({ data: { tenantId: other.id, code: "ZZ-CLI", name: "Cliente ajeno" } });
  neighborId = neighbor.id;
  await seedTrips(tenant, customer.id, "PROPIO", OWN_TRIPS);
  await seedTrips(tenant, neighbor.id, "VECINO", 1);
  await seedTrips(other, stranger.id, "AJENO", 1);

  const portalUser = async (label: string, role: CustomerRole) => {
    const user = await db.user.create({
      data: { name: label, email: `${label}-${tenant.stamp}@e2e.local`, passwordHash: await argon2.hash(secret, { type: argon2.argon2id }), emailVerified: true },
    });
    await db.customerMembership.create({ data: { tenantId: tenant.id, userId: user.id, customerAccountId: customer.id, role } });
    return user.email;
  };
  emails.admin = await portalUser("portal", "CUSTOMER_ADMIN");
  emails.viewer = await portalUser("consulta", "CUSTOMER_VIEWER");
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  if (other) await destroyThrowawayTenant(db, other);
  await db.$disconnect();
});

const trips = (page: Page) => page.locator("#servicios:visible");
const search = (page: Page) => page.getByRole("searchbox", { name: /Buscar en sus solicitudes/ }).filter({ visible: true });
const bottomNav = (page: Page) => page.getByRole("navigation", { name: "Navegación inferior" }).filter({ visible: true });

test("PSEARCH-001 la búsqueda solo devuelve lo del cliente de la sesión, escriba lo que escriba en la URL", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, emails.admin, secret);
  await gotoSettled(page, `/t/${tenant.slug}/portal`);
  await search(page).fill("compartido");
  await page.getByRole("button", { name: "Buscar", exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/portal\?q=compartido$/);
  await expect(page.getByTestId("portal-search-summary").filter({ visible: true })).toContainText(`Servicios${OWN_TRIPS}`);
  await expect(trips(page)).toContainText("ZZ-PROPIO-");
  await expect(trips(page)).not.toContainText("ZZ-VECINO-");
  await expect(trips(page)).not.toContainText("ZZ-AJENO-");

  // La segunda página conserva la búsqueda.
  await trips(page).getByRole("link", { name: "Página 2" }).click();
  await expect(page).toHaveURL(/q=compartido&servicios=2#servicios$/);
  await expect(trips(page)).toContainText("ZZ-PROPIO-001");

  // La referencia exacta del vecino y la de otra empresa no dan nada, ni forzando identificadores en la URL.
  for (const query of ["ZZ-VECINO-001", "ZZ-AJENO-001"]) {
    await gotoSettled(page, `/t/${tenant.slug}/portal?q=${query}&customerAccountId=${neighborId}&tenantId=${other.id}`);
    await expect(page.getByTestId("portal-search-summary").filter({ visible: true })).toContainText("Sin coincidencias");
    await expect(trips(page)).toContainText("Ningún servicio coincide");
  }

  // En el portal de otra empresa no hay membresía: no se entra.
  await gotoSettled(page, `/t/${other.slug}/portal?q=ZZ-AJENO-001`);
  await expect(page).not.toHaveURL(/\/portal/);
  await expect(page.locator("body")).not.toContainText("ZZ-AJENO-001");

  // «Quitar búsqueda» devuelve las listas completas y deja el campo vacío.
  await gotoSettled(page, `/t/${tenant.slug}/portal?q=ZZ-VECINO-001`);
  await page.getByRole("link", { name: "Quitar búsqueda" }).filter({ visible: true }).click();
  await expect(trips(page)).toContainText("ZZ-PROPIO-012");
  await expect(search(page)).toHaveValue("");
});

test("PSEARCH-002 en el teléfono, la barra inferior lleva a cada sección y ofrece solo lo que el rol puede usar", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, emails.admin, secret);
  await gotoSettled(page, `/t/${tenant.slug}/portal?q=compartido`);
  const nav = bottomNav(page);
  await expect(nav.getByRole("listitem")).toHaveText(["Inicio", "Solicitar", "Servicios", "Documentos", "Más"]);
  await expect(nav.getByRole("link", { name: "Inicio" })).toHaveAttribute("aria-current", "location");
  // En el portal hay una sola búsqueda: la de la página, no la de pantallas del centro de control.
  await expect(page.getByRole("button", { name: "Buscar Ctrl K" })).toHaveCount(0);

  await nav.getByRole("link", { name: "Servicios" }).click();
  await expect(page).toHaveURL(/q=compartido#servicios$/);
  await expect(nav.getByRole("link", { name: "Servicios" })).toHaveAttribute("aria-current", "location");
  await expect(page.locator("#servicios:visible h2")).toBeInViewport();

  await nav.getByRole("button", { name: "Más" }).click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("link", { name: "Incidencias" })).toBeVisible();
  await page.keyboard.press("Escape");

  await nav.getByRole("link", { name: "Inicio" }).click();
  await expect(search(page)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

  // Quien solo consulta no ve «Solicitar» ni el formulario.
  await page.context().clearCookies();
  await login(page, emails.viewer, secret);
  await gotoSettled(page, `/t/${tenant.slug}/portal`);
  await expect(bottomNav(page).getByRole("listitem")).toHaveText(["Inicio", "Servicios", "Incidencias", "Documentos", "Más"]);
  await expect(page.locator("#solicitar")).toHaveCount(0);
  await bottomNav(page).getByRole("button", { name: "Más" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Solicitar servicio" })).toHaveCount(0);
});
