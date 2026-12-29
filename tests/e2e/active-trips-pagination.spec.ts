import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient, type TripStatus } from "../../src/generated/prisma";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-069: la lista de viajes activos se pagina con totales reales y ningún viaje queda inaccesible.
 * Tenant descartable con 25 viajes «por asignar» y 22 «asignados», ordenados por fecha programada.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
const byPhase: { por_asignar: { id: string; reference: string }[]; asignado: { id: string; reference: string }[] } = {
  por_asignar: [],
  asignado: [],
};
const DAY = 24 * 3600 * 1000;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  const customerId = (await db.customerAccount.create({ data: { tenantId: tenant.id, code: "ZZ-CLI", name: "Cliente Paginado" } })).id;
  const serviceTypeId = (await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, code: "GENERAL" } })).id;
  let day = 1;
  for (const [phase, status, count] of [
    ["por_asignar", "CONFIRMED", 25],
    ["asignado", "ASSIGNED", 22],
  ] as [keyof typeof byPhase, TripStatus, number][]) {
    for (let n = 1; n <= count; n += 1) {
      const trip = await db.trip.create({
        data: {
          tenantId: tenant.id,
          customerAccountId: customerId,
          serviceTypeId,
          reference: `ZZ-${tenant.stamp}-${phase === "por_asignar" ? "P" : "A"}${String(n).padStart(2, "0")}`,
          status,
          origin: "Puerto de Balboa",
          destination: "Zona Libre de Colón",
          scheduledAt: new Date(Date.now() + day++ * DAY),
        },
      });
      byPhase[phase].push({ id: trip.id, reference: trip.reference });
    }
  }
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

test.afterAll(async () => {
  await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

const cards = (page: Page) => page.locator('[data-testid^="trip-card-"]:visible');
const card = (page: Page, id: string) => page.locator(`[data-testid="trip-card-${id}"]:visible`);
const pager = (page: Page) => page.getByRole("navigation", { name: "Paginación" }).filter({ visible: true });

async function open(page: Page, path: string) {
  await page.goto(`/t/${tenant.slug}${path}`);
  await waitForStreamSettled(page);
}

test("PAG-001 los viajes activos se ven de 20 en 20 con el total real y sin perder ninguno", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await open(page, "/trips");
  await expect(page.getByText("47 servicio(s) en curso").filter({ visible: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(20);
  await expect(pager(page)).toContainText("1–20 de 47");

  const seen: string[] = [];
  for (const [index, expected] of [20, 20, 7].entries()) {
    if (index > 0) await pager(page).getByRole("link", { name: "Siguiente" }).click();
    await expect(pager(page)).toContainText(`de 47`);
    await expect(pager(page).getByRole("link", { name: `Página ${index + 1}` })).toHaveAttribute("aria-current", "page");
    await expect(cards(page)).toHaveCount(expected);
    seen.push(...(await cards(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")!))));
  }
  const all = [...byPhase.por_asignar, ...byPhase.asignado].map((trip) => `trip-card-${trip.id}`);
  expect(seen).toEqual(all);
});

test("PAG-002 el filtro por fase se pagina y conserva la fase al cambiar de página", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await open(page, "/trips?fase=asignado");
  const tabs = page.getByRole("navigation", { name: "Fases de despacho" }).filter({ visible: true });
  await expect(tabs.getByRole("link", { name: /Todos/ })).toContainText("47");
  await expect(tabs.getByRole("link", { name: /Por asignar/ })).toContainText("25");
  await expect(tabs.getByRole("link", { name: /Asignado/ })).toContainText("22");
  await expect(pager(page)).toContainText("1–20 de 22");
  await pager(page).getByRole("link", { name: "Siguiente" }).click();
  await expect(page).toHaveURL(/fase=asignado/);
  await expect(cards(page)).toHaveCount(2);
  await expect(card(page, byPhase.asignado[21]!.id)).toBeVisible();
});

test("PAG-003 los enlaces directos abren la página donde está el viaje", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  const second = byPhase.por_asignar[22]!; // posición 23 → página 2
  const last = byPhase.asignado[21]!; // posición 47 → página 3

  // El recorrido real: la búsqueda global navega en el cliente al viaje, que está en la página 3.
  await open(page, "/trips");
  await page.getByRole("button", { name: "Buscar Ctrl K" }).filter({ visible: true }).first().click();
  await page.getByRole("combobox", { name: "Buscar pantallas y registros" }).fill(last.reference);
  await page.getByRole("option", { name: new RegExp(last.reference) }).click();
  // La búsqueda abre la ficha; desde ella se va a la tarjeta, que está en la página 3.
  await expect(page).toHaveURL(new RegExp(`/trips/${last.id}$`), { timeout: 60_000 });
  await page.getByRole("link", { name: "Abrir en Viajes activos" }).click();
  await expect(page).toHaveURL(new RegExp(`viaje=${last.id}`), { timeout: 60_000 });
  await expect(card(page, last.id)).toBeInViewport();
  await expect(pager(page)).toContainText("41–47 de 47");

  await open(page, `/trips?creado=${second.reference}#trip-${second.id}`);
  await expect(card(page, second.id)).toBeVisible();
  await expect(pager(page)).toContainText("21–40 de 47");

  // Un identificador de otra parte (o inventado) no dice nada: se muestra la primera página.
  for (const value of ["no-es-un-id", "11111111-1111-4111-8111-111111111111"]) {
    await open(page, `/trips?viaje=${value}`);
    await expect(pager(page)).toContainText("1–20 de 47");
  }
});

test("PAG-004 el tablero muestra los totales reales y enlaza al resto de cada columna", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await open(page, "/trips?vista=tablero");
  const column = page.locator('[data-testid="board-col-por_asignar"]:visible');
  await expect(column.locator("header")).toContainText("25");
  await expect(column.getByRole("listitem")).toHaveCount(20);
  await column.getByRole("link", { name: "Ver 5 más en la lista" }).click();
  await expect(page).toHaveURL(/fase=por_asignar&page=2/);
  await expect(cards(page)).toHaveCount(5);
});
