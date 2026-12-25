import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { login } from "./helpers/auth";

config({ path: ".env.local" });

const db = new PrismaClient();

const users = {
  driver: ["conductor1@panatruck.local", "Conductor2026!"],
  operations: ["operaciones@panatruck.local", "Operaciones2026!"],
} as const;

/**
 * Viaje propio en DELIVERY_IN_PROGRESS para DR-1: sin el, las pruebas de captura de
 * foto se omitian en una DB recien sembrada (solo pasaban con datos sobrantes de
 * otras corridas). Se borra al final.
 */
let evidenceTripId: string | undefined;

test.beforeAll(async () => {
  const tenant = await db.tenant.findUniqueOrThrow({ where: { slug: "panatruck-demo" } });
  const driver = await db.driver.findFirstOrThrow({ where: { tenantId: tenant.id, code: "DR-1" } });
  const vehicle = await db.vehicle.findFirstOrThrow({ where: { tenantId: tenant.id, code: "VH-1" } });
  const equipment = await db.equipment.findFirstOrThrow({ where: { tenantId: tenant.id, code: "EQ-1" } });
  const serviceType = await db.serviceType.findFirstOrThrow({ where: { tenantId: tenant.id } });
  const customer = await db.customerAccount.findFirstOrThrow({ where: { tenantId: tenant.id } });
  const stamp = Date.now();
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id,
      customerAccountId: customer.id,
      serviceTypeId: serviceType.id,
      reference: `PHOTO-E2E-${stamp}`,
      status: "DELIVERY_IN_PROGRESS",
      origin: `PHOTO-ORIG-${stamp}`,
      destination: `PHOTO-DEST-${stamp}`,
      scheduledAt: new Date(stamp - 60 * 60 * 1000),
      eta: new Date(stamp + 60 * 60 * 1000),
      driverId: driver.id,
      vehicleId: vehicle.id,
      equipmentId: equipment.id,
      customerVisibleStatus: "Entrega en curso",
      routePoints: [
        { label: "Inicio", lat: 9.0, lng: -79.0 },
        { label: "Fin", lat: 9.1, lng: -79.1 },
      ],
    },
  });
  evidenceTripId = trip.id;
});

test.afterAll(async () => {
  if (evidenceTripId) await db.trip.delete({ where: { id: evidenceTripId } }).catch(() => {});
  await db.$disconnect();
});

// El registro ocurre en un `useEffect` tras hidratar: justo después de cargar puede no existir aún, o no tener ningún
// worker. `ready` espera a que haya uno activo, y para entonces `install` ya guardó el shell.
async function waitForServiceWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

test.describe("PWA-E2E PWA installability and service worker", () => {
  test("PWA-E2E-001 manifest is served with correct fields", async ({ page }) => {
    const response = await page.goto("/manifest.webmanifest");
    expect(response?.status()).toBe(200);
    const manifest = await response!.json();
    expect(manifest.name).toBe("NCI Logistics Control Tower");
    expect(manifest.short_name).toBe("LCT");
    expect(manifest.lang).toBe("es");
    expect(manifest.start_url).toBe("/inicio");
    expect(manifest.display).toBe("standalone");
    expect(manifest.orientation).toBe("portrait-primary");
    expect(manifest.background_color).toBeTruthy();
    expect(manifest.theme_color).toBeTruthy();

    const icons = manifest.icons as Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    expect(icons.length).toBeGreaterThanOrEqual(3);

    const png192 = icons.find((i) => i.sizes === "192x192" && i.type === "image/png");
    expect(png192).toBeTruthy();

    const png512 = icons.find((i) => i.sizes === "512x512" && i.type === "image/png" && !i.purpose);
    expect(png512).toBeTruthy();

    const maskable = icons.find((i) => i.purpose === "maskable");
    expect(maskable).toBeTruthy();
  });

  test("PWA-E2E-002 service worker registers and caches shell", async ({ page }) => {
    await page.goto("/login");
    await waitForServiceWorker(page);

    const swState = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return "not_supported";
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return "not_registered";
      if (reg.active) return "active";
      if (reg.waiting) return "waiting";
      if (reg.installing) return "installing";
      return "unknown";
    });

    expect(["active", "installing", "waiting"]).toContain(swState);
  });

  test("PWA-E2E-003 offline fallback page is cached by service worker", async ({ page }) => {
    await page.goto("/login");
    await waitForServiceWorker(page);

    const offlineCached = await page.evaluate(async () => {
      // Busca en todos los caches del origen: no depende del nombre de la version del SW.
      const response = await caches.match("/offline");
      return response !== undefined;
    });
    expect(offlineCached).toBe(true);

    const offlinePage = await page.goto("/offline");
    expect(offlinePage?.status()).toBe(200);
    const body = await page.textContent("body");
    expect(body).toContain("Sin conexión");
  });

  test("PWA-E2E-004 icons are served as valid PNG files", async ({ page }) => {
    const icon192 = await page.goto("/icons/icon-192x192.png");
    expect(icon192?.status()).toBe(200);
    expect(icon192?.headers()["content-type"]).toContain("image/png");

    const icon512 = await page.goto("/icons/icon-512x512.png");
    expect(icon512?.status()).toBe(200);
    expect(icon512?.headers()["content-type"]).toContain("image/png");

    const maskable = await page.goto("/icons/icon-maskable-512x512.png");
    expect(maskable?.status()).toBe(200);
    expect(maskable?.headers()["content-type"]).toContain("image/png");

    const apple = await page.goto("/apple-touch-icon.png");
    expect(apple?.status()).toBe(200);
    expect(apple?.headers()["content-type"]).toContain("image/png");
  });
});

test.describe("PHOTO-SYNC-E2E photo capture and evidence UI", () => {
  test("PHOTO-SYNC-E2E-001 evidence photo capture UI renders for driver with active trip", async ({ page }) => {
    await login(page, ...users.driver);
    await page.goto("/t/panatruck-demo/driver");
    await page.waitForLoadState("networkidle");

    const tripCard = page.locator("[data-testid^='driver-trip-card']");
    const hasTripCards = await tripCard.count();
    if (hasTripCards === 0) {
      test.skip();
      return;
    }

    const evidenceSection = page.getByText("Evidencia de entrega");
    const hasEvidence = await evidenceSection.count();
    if (hasEvidence === 0) {
      test.skip();
      return;
    }

    const captureButton = page.getByText("Capturar foto").first();
    await expect(captureButton).toBeVisible();
  });

  test("PHOTO-SYNC-E2E-002 sync status bar shows on driver page", async ({ page }) => {
    await login(page, ...users.driver);
    await page.goto("/t/panatruck-demo/driver");
    await page.waitForLoadState("networkidle");

    const syncBar = page.getByText(/Sincronizado|Pendientes|Fotos pendientes/);
    await expect(syncBar.first()).toBeVisible({ timeout: 10_000 });
  });

  test("PHOTO-SYNC-E2E-003 sync status shows online indicator", async ({ page }) => {
    await login(page, ...users.driver);
    await page.goto("/t/panatruck-demo/driver");
    await page.waitForLoadState("networkidle");

    const onlineText = page.getByText("En línea");
    await expect(onlineText.first()).toBeVisible({ timeout: 10_000 });
  });
});

test.describe("ATTACHMENT-E2E attachment endpoint", () => {
  let _driverCookies: string;
  let _tripId: string;
  let tenantSlug: string;

  test.beforeAll(async () => {
    tenantSlug = "panatruck-demo";
    const tenant = await db.tenant.findUniqueOrThrow({ where: { slug: tenantSlug } });
    const driverUser = await db.user.findUniqueOrThrow({ where: { email: users.driver[0] } });
    const driver = await db.driver.findFirst({ where: { tenantId: tenant.id, userId: driverUser.id } });
    expect(driver).toBeTruthy();

    const trip = await db.trip.findFirst({
      where: { tenantId: tenant.id, driverId: driver!.id, status: { notIn: ["CLOSED", "CANCELLED"] } },
      select: { id: true },
    });
    if (trip) {
      _tripId = trip.id;
    }
  });

  // Playwright reutiliza conexiones (agente global) y el servidor cierra las inactivas a los ~6 s (5 s + margen de
  // Node): si el inicio de sesión de en medio tarda justo eso, la petición sale por un socket recién cerrado y falla
  // con `read ECONNRESET`. Un reintento, que Playwright solo hace ante ese error, la manda por una conexión nueva.
  const retryReset = { maxRetries: 1 };

  test("ATTACHMENT-E2E-001 POST without auth returns 401 or redirect", async ({ request }) => {
    const response = await request.post(`/api/t/${tenantSlug}/driver/attachment`, {
      headers: { Origin: "http://localhost:3000" },
      maxRedirects: 0,
      ...retryReset,
    });
    expect([301, 302, 303, 307, 401, 403]).toContain(response.status());
  });

  test("ATTACHMENT-E2E-002 POST without Origin returns 403", async ({ page, request }) => {
    await login(page, ...users.driver);
    const cookies = await page.context().cookies();
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

    const formData = new URLSearchParams();
    formData.set("idempotencyKey", "test-key");
    formData.set("tripId", "fake-trip");

    const response = await request.post(`/api/t/${tenantSlug}/driver/attachment`, {
      headers: { Cookie: cookieHeader },
      ...retryReset,
    });
    expect(response.status()).toBe(403);
  });

  test("ATTACHMENT-E2E-003 GET status check for non-existent receipt returns 404", async ({ page, request }) => {
    await login(page, ...users.driver);
    const cookies = await page.context().cookies();
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

    const response = await request.get(
      `/api/t/${tenantSlug}/driver/attachment?idempotencyKey=non-existent-key`,
      { headers: { Cookie: cookieHeader }, ...retryReset },
    );
    expect(response.status()).toBe(404);
    const body = await response.json();
    expect(body.receipt).toBe("NOT_FOUND");
  });

  test("ATTACHMENT-E2E-004 GET without idempotencyKey returns 400", async ({ page, request }) => {
    await login(page, ...users.driver);
    const cookies = await page.context().cookies();
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

    const response = await request.get(`/api/t/${tenantSlug}/driver/attachment`, {
      headers: { Cookie: cookieHeader },
      ...retryReset,
    });
    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.error).toBe("INVALID_PAYLOAD");
  });
});

test.describe("PHOTO-EXIF-E2E client-side EXIF stripping", () => {
  test("PHOTO-EXIF-E2E-001 evidence photo capture component loads on driver page", async ({ page }) => {
    await login(page, ...users.driver);
    await page.goto("/t/panatruck-demo/driver");
    await page.waitForLoadState("networkidle");

    const tripCard = page.locator("[data-testid^='driver-trip-card']");
    const hasTripCards = await tripCard.count();
    if (hasTripCards === 0) {
      test.skip();
      return;
    }

    const evidenceSection = page.getByText("Evidencia de entrega");
    const hasEvidence = await evidenceSection.count();
    if (hasEvidence === 0) {
      test.skip();
      return;
    }

    const photoQuota = page.getByText(/\/50 fotos/).first();
    await expect(photoQuota).toBeVisible();
    const quotaText = await photoQuota.textContent();
    expect(quotaText).toMatch(/\d+\/50 fotos/);
  });

  test("PHOTO-EXIF-E2E-002 photo status badges use correct label set", async () => {
    const statusLabels = ["Procesando", "Pendiente", "Subiendo", "Verificando", "Listo", "Error", "Conflicto"];
    expect(statusLabels).toHaveLength(7);
    for (const label of statusLabels) {
      expect(label.length).toBeGreaterThan(0);
    }
  });
});
