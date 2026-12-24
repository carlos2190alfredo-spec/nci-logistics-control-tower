import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
import { PrismaClient } from "../../src/generated/prisma";
import { pdfText } from "../../src/lib/server/pdf-text";
import { login } from "./helpers/auth";
import { waitForStreamSettled } from "./helpers/streaming";

/**
 * La demostración se recorre con los datos de `pnpm db:seed`: operaciones aprueba la entrega «Evidencia enviada» y el
 * cliente descarga su comprobante con la firma dibujada. Usa a propósito la empresa sembrada y la deja como estaba.
 */

config({ path: ".env.local" });

const db = new PrismaClient();
const SLUG = "panatruck-demo";

test.describe.configure({ mode: "serial", timeout: 180_000 });

const seededTrip = (suffix: string) =>
  db.trip.findFirstOrThrow({
    where: { tenant: { slug: SLUG }, reference: `${SLUG.toUpperCase()}-${suffix}` },
    include: { proof: true, documents: true, events: true },
  });

let submitted: Awaited<ReturnType<typeof seededTrip>>;

test.beforeAll(async () => {
  submitted = await seededTrip("TR-0007");
});

test.beforeEach(async () => {
  await db.rateLimitBucket.deleteMany({ where: { scope: { in: ["auth.login", "auth.login.fail", "auth.login.ip", "login"] } } });
});

// La aprobación de la prueba se deshace para que las demás pruebas (y una repetición) vean los datos sembrados.
test.afterAll(async () => {
  if (submitted?.proof) {
    const { id: tripId, tenantId, status, customerVisibleStatus, proofReady } = submitted;
    await db.document.deleteMany({ where: { tenantId, tripId, id: { notIn: submitted.documents.map((d) => d.id) } } });
    await db.tripEvent.deleteMany({ where: { tenantId, tripId, id: { notIn: submitted.events.map((e) => e.id) } } });
    for (const document of submitted.documents) {
      await db.document.update({ where: { id: document.id }, data: { visibility: document.visibility } });
    }
    await db.trip.update({ where: { id: tripId }, data: { status, customerVisibleStatus, proofReady } });
    await db.proofOfDelivery.update({
      where: { id: submitted.proof.id },
      data: { status: submitted.proof.status, approvedAt: submitted.proof.approvedAt },
    });
  }
  await db.$disconnect();
});

/** Sigue la redirección firmada de la app y devuelve el archivo tal como lo entrega el almacén. */
async function download(page: Page, url: string) {
  const response = await page.request.get(url, { maxRedirects: 0 });
  expect(response.status(), url).toBe(303);
  const file = await page.request.get(response.headers().location);
  expect(file.status(), url).toBe(200);
  return file.body();
}

function expectSignedPod(pdf: Buffer, receiver: string) {
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  expect(pdfText(pdf)).toContain(`Firma capturada digitalmente por ${receiver}`);
  expect(pdfText(pdf)).not.toContain("Sin firma válida");
  expect(pdf.toString("latin1")).toContain("/Subtype /Image");
}

test("DEMO-001 operaciones aprueba la entrega sembrada y el cliente descarga el PDF firmado", async ({ page, browser }) => {
  expect(submitted.status).toBe("EVIDENCE_SUBMITTED");

  await login(page, "operaciones@panatruck.local", "Operaciones2026!");
  await page.goto(`/t/${SLUG}/trips?viaje=${submitted.id}`);
  await waitForStreamSettled(page);
  const card = page.getByTestId(`trip-card-${submitted.id}`).filter({ visible: true });
  await expect(card.getByRole("img", { name: "Firma de Receptor Demo" })).toBeVisible();
  await expect(card.getByTestId("proof-approval-block")).toHaveCount(0);

  const link = card.getByRole("link", { name: /^Ver foto / });
  await expect(link).toBeVisible();
  const photo = await download(page, (await link.getAttribute("href"))!);
  expect(photo.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

  await card.getByRole("button", { name: "Aprobar evidencia y generar POD" }).click();
  await expect
    .poll(async () => (await db.trip.findUniqueOrThrow({ where: { id: submitted.id } })).status, { timeout: 60_000 })
    .toBe("EVIDENCE_APPROVED");

  const customer = await (await browser.newContext()).newPage();
  await login(customer, "cliente@clienteportuario.local", "Cliente2026!");
  expectSignedPod(await download(customer, `/api/t/${SLUG}/proof/${submitted.id}`), "Receptor Demo");
  await customer.context().close();
});

test("DEMO-002 el viaje cerrado trae su foto publicada y su PDF firmado", async ({ page }) => {
  const closed = await seededTrip("TR-0008");
  expect(closed.proof?.status).toBe("APPROVED");
  const photo = closed.documents.find((document) => document.mimeType === "image/jpeg");
  const pod = closed.documents.find((document) => document.mimeType === "application/pdf");
  expect(photo?.visibility).toBe("CUSTOMER_VISIBLE");
  expect(pod?.visibility).toBe("CUSTOMER_VISIBLE");

  await login(page, "operaciones@panatruck.local", "Operaciones2026!");
  await download(page, `/api/t/${SLUG}/evidence/${photo!.id}`);
  expectSignedPod(await download(page, `/api/t/${SLUG}/evidence/${pod!.id}`), "Receptor Demo");
});
