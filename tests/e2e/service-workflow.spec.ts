import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { hashPassword } from "../../src/lib/server/crypto";
import { login } from "./helpers/auth";
import { gotoSettled, waitForStreamSettled } from "./helpers/streaming";

config({ path: ".env.local" });

const db = new PrismaClient();

const users = {
  customer: ["cliente@clienteportuario.local", "Cliente2026!"],
  operations: ["operaciones@panatruck.local", "Operaciones2026!"],
  driver: ["conductor1@panatruck.local", "Conductor2026!"],
  transOwner: ["owner@translogistica.local", "TransLogistica2026!"],
  panCustomerTwo: ["cliente2@panatruck.local", "Cliente22026!"],
  panDriverTwo: ["conductor2@panatruck.local", "Conductor22026!"],
} as const;

// PNG 1×1 válido (CRC correcto): desde ADR-054 las imágenes se decodifican y una corrupta se rechaza.
const pngFixture = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==",
  "base64",
);

async function logout(page: Page) {
  await page.getByRole("button", { name: "Salir" }).click();
  await page.waitForURL(/\/login$/, { timeout: 10_000 }).catch(async () => {
    await page.context().clearCookies();
    await page.goto("/login");
  });
  await expect(page).toHaveURL(/\/login$/);
}

// Margen para lo que hace el servidor tras un clic (subida, escaneo, re-codificar la imagen, generar el PDF): los 5 s por
// defecto de `expect.poll` se agotan con la máquina cargada y la prueba fallaba con la petición aún en curso.
const SERVER_ACTION = { timeout: 30_000 };

async function tripStatus(tripId: string) {
  return (await db.trip.findUnique({ where: { id: tripId }, select: { status: true } }))?.status;
}

function driverTripCard(page: Page, tripId: string) {
  return page.getByTestId(`driver-trip-card-${tripId}`);
}

async function advanceDriver(page: Page, tripId: string, status: string) {
  await waitForStreamSettled(page);
  const card = driverTripCard(page, tripId);
  await card.locator('select[name="nextStatus"]').selectOption(status);
  await card.getByRole("button", { name: "Confirmar acción" }).click();
  // `networkidle` no espera a la sincronización (la página ya estaba cargada): el paso siguiente espera a la base.
  await expect.poll(() => tripStatus(tripId), SERVER_ACTION).toBe(status);
  await page.waitForLoadState("networkidle");
}

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({
    where: { scope: { in: ["mfa.verify", "auth.mfa.verify", "auth.login", "auth.login.fail", "auth.login.ip", "login"] } },
  });
});

test.describe.serial("E2E-FLOW logistics service workflow", () => {
  test.setTimeout(240_000);

  const stamp = Date.now();
  const uniqueOrigin = `MIT E2E ${stamp}`;
  const uniqueDestination = `Balboa E2E ${stamp}`;
  const booking = `BOOK-E2E-${stamp}`;
  const requestedAt = new Date(stamp + 30 * 24 * 60 * 60 * 1000 + (stamp % 10_000) * 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
  let requestReference = "";
  let tripId = "";
  let tripReference = "";
  let evidencePath = "";

  test.beforeAll(async () => {
    const panatruck = await db.tenant.findUniqueOrThrow({ where: { slug: "panatruck-demo" } });
    const customers = await db.customerAccount.findMany({ where: { tenantId: panatruck.id }, orderBy: { code: "asc" } });
    const customerTwo = customers[1];
    const customerTwoUser = await db.user.upsert({
      where: { email: users.panCustomerTwo[0] },
      update: { active: true, passwordHash: await hashPassword(users.panCustomerTwo[1]) },
      create: {
        email: users.panCustomerTwo[0],
        name: "Cliente Panatruck Dos",
        passwordHash: await hashPassword(users.panCustomerTwo[1]),
      },
    });
    await db.customerMembership.upsert({
      where: {
        customerAccountId_userId_role: {
          customerAccountId: customerTwo.id,
          userId: customerTwoUser.id,
          role: "CUSTOMER_ADMIN",
        },
      },
      update: { active: true },
      create: {
        tenantId: panatruck.id,
        customerAccountId: customerTwo.id,
        userId: customerTwoUser.id,
        role: "CUSTOMER_ADMIN",
      },
    });

    const driverTwoUser = await db.user.upsert({
      where: { email: users.panDriverTwo[0] },
      update: { active: true, passwordHash: await hashPassword(users.panDriverTwo[1]) },
      create: {
        email: users.panDriverTwo[0],
        name: "Conductor Panatruck Dos",
        passwordHash: await hashPassword(users.panDriverTwo[1]),
      },
    });
    await db.tenantMembership.upsert({
      where: {
        tenantId_userId_role: {
          tenantId: panatruck.id,
          userId: driverTwoUser.id,
          role: "DRIVER",
        },
      },
      update: { active: true },
      create: { tenantId: panatruck.id, userId: driverTwoUser.id, role: "DRIVER" },
    });
    await db.driver.updateMany({
      where: { tenantId: panatruck.id, code: "DR-2" },
      data: { userId: driverTwoUser.id },
    });
  });

  test("E2E-FLOW-001 complete request to POD closure", async ({ page }) => {
    evidencePath = path.join(test.info().outputDir, `evidence-${randomUUID()}.png`);
    await mkdir(test.info().outputDir, { recursive: true });
    await writeFile(evidencePath, pngFixture);

    await login(page, ...users.customer);
    await expect(page).toHaveURL(/\/t\/panatruck-demo\/portal$/);
    await page.getByLabel("Tipo de servicio").selectOption({ label: "Transporte de contenedor" });
    await page.getByLabel("Origen").fill(uniqueOrigin);
    await page.getByLabel("Destino").fill(uniqueDestination);
    await page.getByLabel("Fecha requerida").fill(requestedAt);
    await page.getByLabel("Número de contenedor").fill(`NCIU${String(stamp).slice(-7)}`);
    await page.getByLabel("Booking o referencia").fill(booking);
    await page.getByRole("button", { name: "Crear solicitud" }).click();
    await page.waitForLoadState("networkidle");
    await expect.poll(async () => db.serviceRequest.count({ where: { origin: uniqueOrigin, destination: uniqueDestination } }), SERVER_ACTION).toBe(1);
    await logout(page);

    const request = await db.serviceRequest.findFirstOrThrow({
      where: { origin: uniqueOrigin, destination: uniqueDestination },
    });
    requestReference = request.reference;

    await login(page, ...users.operations);
    await expect(page).toHaveURL(/\/t\/panatruck-demo$/);
    const requestCard = page.getByTestId(`request-card-${request.id}`);
    await expect(requestCard.getByText(requestReference)).toBeVisible();
    await requestCard.getByRole("button", { name: "Confirmar y convertir" }).click();
    await page.waitForLoadState("networkidle");

    await expect.poll(async () => db.trip.count({ where: { serviceRequestId: request.id } }), SERVER_ACTION).toBe(1);
    const trip = await db.trip.findFirstOrThrow({ where: { serviceRequestId: request.id } });
    tripId = trip.id;
    tripReference = trip.reference;
    // La lista está paginada (ADR-069): el enlace directo abre la página donde está este viaje.
    await gotoSettled(page, `/t/panatruck-demo/trips?viaje=${tripId}`);

    const operationsTripCard = page.getByTestId(`trip-card-${tripId}`);
    // El listado de conductores puede tener uno de offline-testing (Juan
    // Offline) que ordena alfabéticamente antes que DR-1. Seleccionamos DR-1
    // explícitamente para que el flujo termine con el conductor esperado.
    const dr1 = await db.driver.findFirstOrThrow({ where: { tenantId: trip.tenantId, code: "DR-1" } });
    await operationsTripCard.locator('select[name="driverId"]').selectOption(dr1.id);
    await operationsTripCard.getByRole("button", { name: "Asignar" }).click();
    await page.waitForLoadState("networkidle");
    await expect.poll(async () => {
      const assigned = await db.trip.findUnique({ where: { id: tripId }, select: { status: true, driverId: true } });
      return assigned?.driverId ? assigned.status : "UNASSIGNED";
    }, SERVER_ACTION).toBe("ASSIGNED");
    await logout(page);

    await login(page, ...users.driver);
    await gotoSettled(page, "/t/panatruck-demo/driver");
    await expect(driverTripCard(page, tripId).getByText(uniqueOrigin).locator("visible=true").first()).toBeVisible();
    // COD-01: dos toques seguidos SIN elegir nada en el selector ni recargar. El segundo debe avanzar el viaje (antes
    // reenviaba «confirmado», el servidor respondía DUPLICATE y la pantalla decía «confirmada» sin que nada cambiara).
    await waitForStreamSettled(page);
    await driverTripCard(page, tripId).getByRole("button", { name: "Confirmar acción" }).click();
    await expect.poll(() => tripStatus(tripId), SERVER_ACTION).toBe("DRIVER_CONFIRMED");
    await page.waitForLoadState("networkidle");
    await waitForStreamSettled(page);
    await expect(driverTripCard(page, tripId).getByText(/Acción confirmada por el servidor: «/)).toBeVisible();
    await driverTripCard(page, tripId).getByRole("button", { name: "Confirmar acción" }).click();
    await expect.poll(() => tripStatus(tripId), SERVER_ACTION).toBe("EN_ROUTE_TO_ORIGIN");
    await page.waitForLoadState("networkidle");
    for (const status of [
      "ARRIVED_AT_ORIGIN",
      "WAITING_AT_ORIGIN",
      "LOADING_OR_PICKUP",
      "IN_TRANSIT",
      "ARRIVED_AT_DESTINATION",
      "DELIVERY_IN_PROGRESS",
      "DELIVERED",
      "EVIDENCE_PENDING",
    ]) {
      await advanceDriver(page, tripId, status);
    }
    const driverCard = driverTripCard(page, tripId);
    await driverCard.getByLabel("Descripción interna de incidencia").fill("Demora E2E por espera en terminal.");
    await driverCard.getByLabel("Mensaje para el cliente").fill("Incidencia E2E visible para cliente.");
    await driverCard.getByRole("button", { name: "Reportar" }).click();
    await expect.poll(() => db.incident.count({ where: { tripId } }), SERVER_ACTION).toBe(1);
    await page.waitForLoadState("networkidle");

    const refreshedDriverCard = driverTripCard(page, tripId);
    await refreshedDriverCard.getByLabel("Nombre del receptor").fill("Receptor E2E");
    await refreshedDriverCard.getByLabel("Observación de entrega").fill("Entrega E2E sin novedades finales.");
    await refreshedDriverCard.getByLabel("Fotografía o documento de evidencia").setInputFiles(evidencePath);
    // COD-04: sin receptor precargado y sin firma no se registra la evidencia.
    await expect(refreshedDriverCard.getByLabel("Nombre del receptor")).toHaveValue("Receptor E2E");
    await refreshedDriverCard.getByRole("button", { name: "Registrar evidencia y firma" }).click();
    await expect(refreshedDriverCard.getByText("El receptor debe firmar en el recuadro")).toBeVisible();
    expect(await db.trip.findUnique({ where: { id: tripId }, select: { status: true } })).toMatchObject({ status: "EVIDENCE_PENDING" });
    // Lo escrito y el archivo se conservan tras el rechazo: solo falta firmar.
    await expect(refreshedDriverCard.getByLabel("Nombre del receptor")).toHaveValue("Receptor E2E");
    await expect(refreshedDriverCard.getByLabel("Observación de entrega")).toHaveValue("Entrega E2E sin novedades finales.");
    const pad = refreshedDriverCard.locator("canvas");
    // La cabecera fija tapa la parte alta de la ventana: `scrollIntoViewIfNeeded` daba por visible un recuadro que estaba
    // debajo, el `mouse.down` caía en la cabecera y la firma quedaba vacía. `hover` comprueba que el punto recibe eventos.
    await pad.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await pad.hover({ position: { x: 30, y: 40 } });
    const box = (await pad.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 70, { steps: 8 });
    await page.mouse.move(box.x + 200, box.y + 35, { steps: 8 });
    await page.mouse.up();
    await expect(refreshedDriverCard.locator('input[name="signatureData"]')).toHaveValue(/^data:image\/png;base64,/);
    await refreshedDriverCard.getByRole("button", { name: "Registrar evidencia y firma" }).click();
    await expect.poll(() => tripStatus(tripId), SERVER_ACTION).toBe("EVIDENCE_SUBMITTED");
    await page.waitForLoadState("networkidle");
    await logout(page);

    await login(page, ...users.operations);
    // ADR-077: el mensaje del conductor no llega al cliente hasta que operaciones lo publica.
    const reported = await db.incident.findFirstOrThrow({ where: { tripId } });
    expect(reported).toMatchObject({ visibleToCustomer: false, customerMessage: "Incidencia E2E visible para cliente." });
    await gotoSettled(page, `/t/panatruck-demo/incidents?ver=revisar`);
    await page.getByTestId(`incident-card-${reported.id}`).filter({ visible: true }).getByRole("button", { name: "Publicar para el cliente" }).click();
    await expect.poll(async () => (await db.incident.findUniqueOrThrow({ where: { id: reported.id } })).visibleToCustomer, SERVER_ACTION).toBe(true);
    await gotoSettled(page, `/t/panatruck-demo/trips?viaje=${tripId}`);
    const proofCard = page.getByTestId(`trip-card-${tripId}`);
    await proofCard.getByRole("button", { name: "Aprobar evidencia y generar POD" }).click();
    await page.waitForLoadState("networkidle");
    await expect.poll(async () => {
      const approved = await db.trip.findUnique({ where: { id: tripId }, select: { status: true, proofReady: true } });
      return approved?.proofReady ? approved.status : "POD_PENDING";
    }, SERVER_ACTION).toBe("EVIDENCE_APPROVED");
    await gotoSettled(page, `/t/panatruck-demo/trips?viaje=${tripId}`);
    const closeCard = page.getByTestId(`trip-card-${tripId}`);
    await closeCard.locator('select[name="nextStatus"]').selectOption("CLOSED");
    await closeCard.getByRole("button", { name: "Avanzar" }).click();
    // Sin esto se cerraba sesión con el cierre aún en curso y el portal podía no decir «Servicio cerrado».
    await expect.poll(() => tripStatus(tripId), SERVER_ACTION).toBe("CLOSED");
    await page.waitForLoadState("networkidle");
    await logout(page);

    await login(page, ...users.customer);
    await expect(page.getByText(uniqueOrigin).first()).toBeVisible();
    await expect(page.getByText("Servicio cerrado").first()).toBeVisible();
    await expect(page.getByText("Incidencia E2E visible para cliente.").first()).toBeVisible();
    const podResponse = await page.request.get(`/api/t/panatruck-demo/proof/${tripId}`);
    expect(podResponse.ok()).toBe(true);
    expect(podResponse.headers()["content-type"]).toContain("application/pdf");

    const [podDocument, evidenceDocument, notifications, auditLogs] = await Promise.all([
      db.document.findFirst({ where: { tripId, mimeType: "application/pdf", visibility: "CUSTOMER_VISIBLE" } }),
      db.document.findFirst({ where: { tripId, mimeType: "image/png", visibility: "CUSTOMER_VISIBLE" } }),
      db.notificationDelivery.count({ where: { tenantId: request.tenantId, customerAccountId: request.customerAccountId } }),
      db.auditLog.count({ where: { tenantId: request.tenantId, entityId: { in: [request.id, tripId] } } }),
    ]);
    expect(podDocument?.objectKey).toContain(`/trips/${tripReference}/pod/`);
    expect(evidenceDocument?.objectKey).toContain(`/trips/${tripReference}/evidence/`);
    expect(notifications).toBeGreaterThan(0);
    expect(auditLogs).toBeGreaterThan(0);
  });

  test("E2E-FLOW-002 TransLogistica user cannot access created Panatruck POD", async ({ page }) => {
    await login(page, ...users.transOwner);
    const response = await page.request.get(`/api/t/panatruck-demo/proof/${tripId}`, { maxRedirects: 0 });
    expect([303, 307, 404]).toContain(response.status());
    const body = await response.text();
    expect(body).not.toContain(tripReference);
  });

  test("E2E-FLOW-003 other Panatruck customer cannot access created POD", async ({ page }) => {
    await login(page, ...users.panCustomerTwo);
    const response = await page.request.get(`/api/t/panatruck-demo/proof/${tripId}`, { maxRedirects: 0 });
    expect(response.status()).toBe(404);
    const body = await response.text();
    expect(body).not.toContain(tripReference);
  });

  test("E2E-FLOW-004 unassigned driver cannot see created trip", async ({ page }) => {
    await login(page, ...users.panDriverTwo);
    await gotoSettled(page, "/t/panatruck-demo/driver");
    await expect(page.getByText(uniqueOrigin)).toHaveCount(0);
    await expect(page.getByText(tripReference)).toHaveCount(0);
  });
});
