import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const readObject = vi.hoisted(() => vi.fn<(key: string) => Promise<Buffer>>());
vi.mock("@/lib/server/storage", () => ({ readObject }));

import { pdfText } from "./pdf-text";
import { generateProofOfDeliveryPdf } from "./pod-pdf";
import { loadPodPhotos, POD_MAX_PHOTOS, POD_PHOTO_MAX_SIDE_PX, podPhotoDocuments } from "./pod-photos";

const key = (name: string) => `tenants/demo/trips/TR-1/evidence/${name}`;
const photo = (name: string, extra: Record<string, unknown> = {}) => ({
  id: name, proofId: "p1", objectKey: key(name), mimeType: "image/jpeg", visibility: "CUSTOMER_VISIBLE",
  uploadedById: "u1", filename: name, createdAt: new Date("2026-12-01T00:00:00Z"), ...extra,
});
const attachment = (name: string, extra: Record<string, unknown> = {}) => ({ objectKey: key(name), status: "AVAILABLE", rejectedAt: null, ...extra });

const trip = (documents: unknown[], fileAttachments: unknown[]) =>
  ({
    id: "t1",
    reference: "TR-1",
    origin: "Colón",
    destination: "Balboa",
    scheduledAt: new Date("2026-12-01T12:00:00Z"),
    tenant: { name: "Empresa", legalName: "Empresa de Carga S.A.", taxId: "155-1-2026 DV 10", branding: { wordmark: "Empresa", phone: "300-0000", address: "Vía España" } },
    customerAccount: { name: "Cliente" },
    serviceType: { name: "Carga" },
    vehicle: { code: "CAM-1", plate: "AB1234" },
    equipment: null,
    driver: null,
    proof: { id: "p1", receiverName: "Ana", deliveredAt: new Date(), approvedAt: new Date(), observation: null, signatureSvg: "sin firma" },
    documents,
    fileAttachments,
    events: [],
  }) as unknown as Parameters<typeof generateProofOfDeliveryPdf>[0];

let large: Buffer;

beforeEach(async () => {
  large ??= await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#336699" } }).webp().toBuffer();
  readObject.mockReset();
  readObject.mockResolvedValue(large);
});

describe("fotos del comprobante", () => {
  it("solo las aprobadas, limpias y de esta entrega", () => {
    const documents = [
      photo("buena.jpg"),
      photo("interna.jpg", { visibility: "INTERNAL" }),
      photo("otra-entrega.jpg", { proofId: "p0" }),
      photo("cuarentena.jpg"),
      photo("rechazada.jpg"),
      photo("sin-archivo.jpg"),
      photo("papel.pdf", { mimeType: "application/pdf" }),
    ];
    const attachments = [
      attachment("buena.jpg"),
      attachment("interna.jpg"),
      attachment("otra-entrega.jpg"),
      attachment("cuarentena.jpg", { status: "PENDING_SCAN" }),
      attachment("rechazada.jpg", { rejectedAt: new Date() }),
      attachment("papel.pdf"),
    ];
    expect(podPhotoDocuments(trip(documents, attachments)).map((d) => d.filename)).toEqual(["buena.jpg"]);
  });

  it("las reduce a JPEG, pone un tope y cuenta las que no se leen", async () => {
    const names = Array.from({ length: POD_MAX_PHOTOS + 2 }, (_, i) => `f${i}.webp`);
    readObject.mockRejectedValueOnce(new Error("sin almacenamiento"));
    const result = await loadPodPhotos(trip(names.map((n) => photo(n, { mimeType: "image/webp" })), names.map((n) => attachment(n))));
    expect(result).toMatchObject({ omitted: 2, unreadable: 1 });
    expect(result.images).toHaveLength(POD_MAX_PHOTOS - 1);
    const jpeg = Buffer.from(result.images[0]!.replace("data:image/jpeg;base64,", ""), "base64");
    const size = await sharp(jpeg).metadata();
    expect(size.format).toBe("jpeg");
    expect(Math.max(size.width!, size.height!)).toBe(POD_PHOTO_MAX_SIDE_PX);
  }, 20_000);

  it("el comprobante lleva las fotos, la placa y los datos de la empresa", async () => {
    const names = ["a.jpg", "b.jpg", "c.jpg"];
    readObject.mockResolvedValue(await sharp(large).jpeg().toBuffer());
    const pdf = await generateProofOfDeliveryPdf(trip(names.map((n) => photo(n)), names.map((n) => attachment(n))));
    const text = pdfText(pdf);
    for (const expected of ["Fotos de la entrega", "Empresa de Carga S.A.", "155-1-2026 DV 10", "300-0000", "Placa AB1234"]) {
      expect(text).toContain(expected);
    }
    expect((pdf.toString("latin1").match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThanOrEqual(1);
    expect(pdf.byteLength).toBeLessThan(1_500_000);
  }, 20_000);

  it("sin fotos ni datos opcionales no deja huecos", async () => {
    const bare = trip([], []) as unknown as { tenant: Record<string, unknown> };
    bare.tenant = { name: "Empresa", legalName: "Empresa S.A.", taxId: null, branding: null };
    const text = pdfText(await generateProofOfDeliveryPdf(bare as never));
    expect(text).not.toContain("Fotos de la entrega");
    expect(text).not.toContain("RUC");
    expect(readObject).not.toHaveBeenCalled();
  });
});
