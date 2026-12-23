import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { TOTP } from "otpauth";
import { PrismaClient } from "../../src/generated/prisma";
import { hashRecoveryCode } from "../../src/lib/server/mfa-crypto";
import { login, SEED_TOTP_SECRET } from "./helpers/auth";
import { createThrowawayTenant, destroyThrowawayTenant, type ThrowawayTenant } from "./helpers/tenant-factory";

/**
 * ADR-074: huella o llave como segundo factor adicional, de punta a punta con el autenticador virtual de Chromium
 * (firmas WebAuthn reales). La cuenta es la del propietario descartable, que entra con contraseña y TOTP.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
let tenant: ThrowawayTenant;
let ownerId: string;

const totpNow = () => new TOTP({ secret: SEED_TOTP_SECRET, algorithm: "SHA1", digits: 6, period: 30 }).generate();

async function passwordStep(page: Page) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Correo").fill(tenant.owner.email);
  await page.getByLabel("Contraseña").fill(tenant.owner.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL(/\/mfa\/verify/, { timeout: 60_000 });
}

test.beforeAll(async () => {
  tenant = await createThrowawayTenant(db);
  ownerId = (await db.user.findUniqueOrThrow({ where: { email: tenant.owner.email } })).id;
});

test.afterAll(async () => {
  if (tenant) await destroyThrowawayTenant(db, tenant);
  await db.$disconnect();
});

test("PASSKEY-001 alta con contraseña y código, entrada con la llave, y baja", async ({ page, context }) => {
  test.setTimeout(300_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const card = page.locator('[data-testid="passkeys"]:visible');
  const openSecurity = async () => {
    await page.goto("/account/security", { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle");
    await expect(card).toBeVisible({ timeout: 60_000 });
  };

  await login(page, tenant.owner.email, tenant.owner.password);
  await openSecurity();
  await expect(card).toContainText("Aún no tiene llaves");

  // Sin volver a demostrar quién es, no hay llave.
  await card.locator("summary", { hasText: "Agregar huella o llave" }).click();
  await card.getByLabel("Nombre para reconocerla").fill("Huella de prueba");
  await card.getByLabel("Su contraseña").fill("no-es-la-contraseña");
  await card.getByLabel("Código del autenticador").fill(totpNow());
  await card.getByRole("button", { name: "Agregar huella o llave" }).click();
  await expect(card).toContainText("Contraseña o código incorrectos", { timeout: 30_000 });
  expect(await db.webauthnCredential.count({ where: { userId: ownerId } })).toBe(0);

  await card.getByLabel("Su contraseña").fill(tenant.owner.password);
  await card.getByLabel("Código del autenticador").fill(totpNow());
  await card.getByRole("button", { name: "Agregar huella o llave" }).click();
  await expect(card.getByTestId("passkey-row")).toContainText("Huella de prueba", { timeout: 30_000 });
  await expect(card.getByTestId("passkey-row")).toContainText("aún sin usar");

  // Entrar: contraseña y después la llave, sin escribir ningún código.
  await context.clearCookies();
  await passwordStep(page);
  await page.getByRole("button", { name: "Usar huella o llave" }).click();
  await page.waitForURL(new RegExp(`/t/${tenant.slug}`), { timeout: 60_000 });
  const session = await db.session.findFirstOrThrow({ where: { userId: ownerId, revokedAt: null }, orderBy: { createdAt: "desc" } });
  expect(session.authLevel).toBe("MFA_VERIFIED");
  expect(await db.auditLog.count({ where: { actorId: ownerId, action: "mfa.login_verified_passkey" } })).toBe(1);

  // El código de siempre sigue sirviendo.
  await context.clearCookies();
  await passwordStep(page);
  await page.getByLabel("Código de verificación").fill(totpNow());
  await page.getByRole("button", { name: "Verificar" }).click();
  await page.waitForURL(new RegExp(`/t/${tenant.slug}`), { timeout: 60_000 });

  // Quitarla también pide contraseña y un segundo factor; sin el teléfono vale un código de recuperación, que se gasta.
  const recovery = "aaaaa-bbbbb-ccccc-ddddd";
  await db.mfaRecoveryCode.create({ data: { userId: ownerId, codeHash: hashRecoveryCode(recovery) } });
  await openSecurity();
  await expect(card.getByTestId("passkey-row")).toContainText("usada por última vez");
  await card.locator("summary", { hasText: "Quitar «Huella de prueba»" }).click();
  const row = card.getByTestId("passkey-row");
  await row.getByLabel("Contraseña").fill(tenant.owner.password);
  await row.getByLabel("Código del autenticador o de recuperación").fill(recovery);
  await row.getByRole("button", { name: "Quitar llave" }).click();
  await expect(card).toContainText("Aún no tiene llaves", { timeout: 30_000 });
  expect((await db.mfaRecoveryCode.findFirstOrThrow({ where: { userId: ownerId } })).usedAt).not.toBeNull();

  await context.clearCookies();
  await passwordStep(page);
  await expect(page.getByRole("button", { name: "Verificar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Usar huella o llave" })).toHaveCount(0);
  expect(await db.auditLog.count({ where: { actorId: ownerId, action: { in: ["mfa.passkey_registered", "mfa.passkey_removed"] } } })).toBe(2);
});
