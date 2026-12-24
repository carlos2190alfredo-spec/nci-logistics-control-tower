import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login, totpCodeFor } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * SEG-08 (ADR-078): quien lleva más de 15 minutos sin demostrar quién es lo confirma antes de una acción delicada.
 * La prueba no espera: envejece en la base local la constancia del acceso.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
});
test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login", "auth.mfa.manage"] } } });
});
test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

/** Deja todas las constancias de la cuenta a 20 minutos: como quien lleva rato trabajando. */
async function ageIdentity(userId: string) {
  const old = new Date(Date.now() - 20 * 60_000);
  await db.mfaChallenge.updateMany({ where: { userId }, data: { completedAt: old, createdAt: old, expiresAt: old } });
}

const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Confirme que es usted" });

async function openSettled(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
}

test("REAUTH-001 el propietario quita un acceso: se le pide el código y la acción se completa", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, tenant.owner.email, tenant.owner.password);
  await ageIdentity(tenant.owner.id);
  const membership = () => db.tenantMembership.findFirstOrThrow({ where: { tenantId: tenant.id, userId: tenant.ops.id } });

  await openSettled(page, `/t/${tenant.slug}/admin/users`);
  const row = page.getByRole("row").filter({ hasText: tenant.ops.email });
  await row.getByRole("button", { name: "Desactivar" }).click();
  await row.getByRole("button", { name: "Sí, desactivar" }).click();

  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  expect((await membership()).active).toBe(true);

  await dialog.getByLabel("Código de verificación").fill(await totpCodeFor(tenant.owner.email));
  await dialog.getByRole("button", { name: "Confirmar y continuar" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await membership()).active, { timeout: 30_000 }).toBe(false);
  expect(await db.auditLog.count({ where: { actorId: tenant.owner.id, action: "auth.identity_confirmed" } })).toBe(1);

  // Dentro de la ventana no se vuelve a preguntar.
  await openSettled(page, `/t/${tenant.slug}/admin/users`);
  await page.getByRole("row").filter({ hasText: tenant.ops.email }).getByRole("button", { name: "Activar" }).click();
  await expect.poll(async () => (await membership()).active, { timeout: 30_000 }).toBe(true);
  await expect(dialogOf(page)).toHaveCount(0);
});

test("REAUTH-002 quien no usa segundo factor cancela un viaje con su contraseña; al desistir no cambia nada", async ({ page }) => {
  test.setTimeout(240_000);
  const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: `C-${tenant.stamp}`, name: `Cliente ${tenant.stamp}` } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id, active: true } });
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customer.id,
      serviceTypeId: serviceType.id,
      reference: `REAUTH-${tenant.stamp}`,
      status: "CONFIRMED",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date(Date.now() + 3 * 24 * 3600 * 1000),
    },
  });
  const status = async () => (await db.trip.findUniqueOrThrow({ where: { id: trip.id } })).status;

  await login(page, tenant.ops.email, tenant.ops.password);
  await ageIdentity(tenant.ops.id);
  await openSettled(page, `/t/${tenant.slug}/trips?viaje=${trip.id}`);
  const card = page.getByTestId(`trip-card-${trip.id}`);
  const askToCancel = async () => {
    await card.getByRole("button", { name: "Aplicar excepción" }).click();
    await card.getByRole("button", { name: "Sí, cancelar el servicio" }).click();
    await expect(dialogOf(page)).toBeVisible({ timeout: 30_000 });
  };
  await card.getByText("Cancelar o registrar excepción").click();
  await card.getByLabel("Acción de excepción").selectOption("CANCELLED");
  await card.getByLabel("Motivo").fill("El cliente desistió de la carga");

  await askToCancel();
  await dialogOf(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(card.getByText("No se hizo el cambio: falta confirmar que es usted.")).toBeVisible();
  expect(await status()).toBe("CONFIRMED");

  await askToCancel();
  const dialog = dialogOf(page);
  await dialog.getByLabel("Contraseña").fill("no-es-la-contraseña");
  await dialog.getByRole("button", { name: "Confirmar y continuar" }).click();
  await expect(dialog.getByText("Contraseña incorrecta.")).toBeVisible({ timeout: 30_000 });
  expect(await status()).toBe("CONFIRMED");

  await dialog.getByLabel("Contraseña").fill(tenant.ops.password);
  await dialog.getByRole("button", { name: "Confirmar y continuar" }).click();
  await expect.poll(status, { timeout: 30_000 }).toBe("CANCELLED");
  // El motivo escrito antes de confirmar llega con la acción repetida.
  const event = await db.tripEvent.findFirstOrThrow({ where: { tripId: trip.id, toStatus: "CANCELLED" } });
  expect(event.reason).toBe("El cliente desistió de la carga");
});

test("REAUTH-003 con huella o llave se confirma sin escribir ningún código", async ({ page, context }) => {
  test.setTimeout(300_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await login(page, tenant.owner.email, tenant.owner.password);
  await openSettled(page, "/account/security");
  const card = page.locator('[data-testid="passkeys"]:visible');
  await card.locator("summary", { hasText: "Agregar huella o llave" }).click();
  await card.getByLabel("Nombre para reconocerla").fill("Llave de prueba");
  await card.getByLabel("Su contraseña").fill(tenant.owner.password);
  await card.getByLabel("Código del autenticador").fill(await totpCodeFor(tenant.owner.email));
  await card.getByRole("button", { name: "Agregar huella o llave" }).click();
  await expect(card.getByTestId("passkey-row")).toContainText("Llave de prueba", { timeout: 30_000 });

  await ageIdentity(tenant.owner.id);
  const email = `llave-${tenant.stamp}@e2e.local`;
  await openSettled(page, `/t/${tenant.slug}/admin/users/new`);
  await page.getByLabel(/Nombre completo/).fill("Persona Nueva");
  await page.getByLabel(/Correo/).fill(email);
  await page.getByLabel(/^Rol/).selectOption({ label: "Despachador" });
  await page.getByRole("button", { name: "Crear usuario" }).click();

  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  expect(await db.user.count({ where: { email } })).toBe(0);
  await dialog.getByRole("button", { name: "Usar huella o llave" }).click();
  await expect.poll(async () => db.user.count({ where: { email } }), { timeout: 30_000 }).toBe(1);
});

test("REAUTH-004 antes de activar un segundo factor con la sesión vieja se pide la contraseña", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, tenant.ops.email, tenant.ops.password);
  await ageIdentity(tenant.ops.id);
  await openSettled(page, "/account/security/mfa/setup");
  await expect(page.getByTestId("mfa-qr-code")).toHaveCount(0);

  await page.getByLabel("Contraseña").fill(tenant.ops.password);
  await page.getByRole("button", { name: "Confirmar y continuar" }).click();
  await expect(page.getByTestId("mfa-qr-code")).toBeVisible({ timeout: 30_000 });
});
