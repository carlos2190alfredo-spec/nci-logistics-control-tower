import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { pdfText } from "./pdf-text";
import { generateFinancePdf } from "./finance-pdf";
import { generateProofOfDeliveryPdf } from "./pod-pdf";

// 2026-12-01T02:30Z es 30 de noviembre, 9:30 p. m. en Panamá: si el documento usa UTC, cambia hasta el día.
const LATE = new Date("2026-12-01T02:30:00.000Z");

const summary = { revenue: 10, cost: 4, margin: 6, marginPct: 60, nonBillableCost: 0, byCategory: {} as never };

describe("prueba de entrega (COD-10)", () => {
  it("muestra hora de Panamá, estados en español y ningún evento interno", async () => {
    const pdf = await generateProofOfDeliveryPdf({
      id: "t1",
      reference: "TR-1",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: LATE,
      tenant: { name: "Empresa", branding: null },
      customerAccount: { name: "Cliente" },
      serviceType: { name: "Carga" },
      vehicle: null,
      equipment: null,
      driver: null,
      proof: { receiverName: "Ana", deliveredAt: LATE, approvedAt: LATE, observation: null, signatureSvg: "sin firma" },
      documents: [],
      fileAttachments: [],
      events: [
        { createdAt: LATE, toStatus: "IN_TRANSIT", note: "En camino", visibleToCustomer: true },
        { createdAt: LATE, toStatus: "EVIDENCE_PENDING", note: "Nota solo para la oficina", visibleToCustomer: false },
      ],
    } as never);
    const text = pdfText(pdf);
    expect(text).toContain("En camino");
    expect(text).toContain("30 nov 2026");
    expect(text).not.toContain("2026-12-01");
    expect(text).not.toContain("IN_TRANSIT");
    expect(text).not.toContain("Nota solo para la oficina");
  });
});

describe("firma del receptor", () => {
  it("queda dibujada en el comprobante", async () => {
    const stroke = await sharp({ create: { width: 200, height: 80, channels: 3, background: "#10233b" } }).png({ compressionLevel: 0 }).toBuffer();
    const pdf = await generateProofOfDeliveryPdf({
      id: "t3",
      reference: "TR-3",
      origin: "a",
      destination: "b",
      scheduledAt: LATE,
      tenant: { name: "Empresa", branding: null },
      customerAccount: { name: "Cliente" },
      serviceType: { name: "Carga" },
      proof: { receiverName: "Ana", deliveredAt: LATE, approvedAt: LATE, observation: null, signatureSvg: `data:image/png;base64,${stroke.toString("base64")}` },
      documents: [],
      fileAttachments: [],
      events: [],
    } as never);
    expect(pdfText(pdf)).toContain("Firma capturada digitalmente por Ana");
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  });
});

describe("firma guardada dañada", () => {
  it("el documento se genera igual y lo dice, sin colgarse", async () => {
    // Firma PNG real con los datos de imagen (IDAT) corrompidos: cabecera válida, contenido ilegible.
    const noise = Buffer.alloc(120 * 60 * 4);
    for (let i = 0; i < noise.length; i += 1) noise[i] = (i * 2_654_435_761) % 251;
    const png = await sharp(noise, { raw: { width: 120, height: 60, channels: 4 } }).png().toBuffer();
    png.fill(0x37, png.indexOf("IDAT") + 4, png.indexOf("IDAT") + 200);
    const pdf = await generateProofOfDeliveryPdf({
      id: "t2",
      reference: "TR-2",
      origin: "a",
      destination: "b",
      scheduledAt: LATE,
      tenant: { name: "Empresa", branding: null },
      customerAccount: { name: "Cliente" },
      serviceType: { name: "Carga" },
      proof: { receiverName: "Ana", deliveredAt: LATE, approvedAt: LATE, observation: null, signatureSvg: `data:image/png;base64,${png.toString("base64")}` },
      documents: [],
      fileAttachments: [],
      events: [],
    } as never);
    expect(pdfText(pdf)).toContain("Firma capturada pero no representable");
  }, 15_000);
});

describe("saltos de página del comprobante", () => {
  /** pdfkit escribe el texto de cada página en su propio flujo comprimido. */
  const pageTexts = (pdf: Buffer) =>
    [...pdf.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)]
      .map((match) => pdfText(Buffer.from(`stream\n${match[1]}\nendstream`, "latin1")))
      .filter(Boolean);

  // Con observaciones y documentos de distinto largo los saltos caen en sitios distintos.
  it("ni el pie «Generado» ni un título quedan solos, con el contenido que sea", async () => {
    let pagesSeen = 1;
    for (let count = 0; count <= 70; count += 1) {
      const pdf = await generateProofOfDeliveryPdf({
        id: "t4",
        reference: "TR-4",
        origin: "a",
        destination: "b",
        scheduledAt: LATE,
        tenant: { name: "Empresa", branding: null },
        customerAccount: { name: "Cliente" },
        serviceType: { name: "Carga" },
        proof: null,
        documents: Array.from({ length: count % 36 }, (_, i) => ({ filename: `guia-${i}.pdf`, mimeType: "application/pdf", visibility: "CUSTOMER_VISIBLE", uploadedById: null })),
        fileAttachments: [],
        events: Array.from({ length: count }, () => ({ createdAt: LATE, toStatus: "IN_TRANSIT", note: "En camino", visibleToCustomer: true })),
      } as never);
      const pages = pageTexts(pdf);
      pagesSeen = Math.max(pagesSeen, pages.length);
      for (const page of pages) {
        expect(page.split("\n").at(-1), `${count} eventos`).not.toMatch(/^(Línea de tiempo|Firma del receptor)$/);
      }
      const last = pages.at(-1) ?? "";
      expect(last, `${count} eventos`).toContain("Generado:");
      expect(last.split("\n").length, `${count} eventos`).toBeGreaterThan(1);
    }
    // El recorrido tiene que haber pasado por varios saltos de página.
    expect(pagesSeen).toBeGreaterThan(1);
  }, 60_000);
});

describe("reporte financiero (FIN-08, FIN-13)", () => {
  it("fecha en hora de Panamá y declara lo que recorta", async () => {
    const trips = Array.from({ length: 31 }, (_, i) => ({ tripId: `t${i}`, reference: `TR-${i}`, customerId: "c", customerCode: "C1", customerName: "Cliente", route: "A → B", driverId: "", driverName: "", driverCode: "", vehicleCode: "", equipmentCode: "", summary, billing: null, toBill: 0 }));
    const groups = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, label: `Grupo ${i}`, count: 1, summary }));
    const pdf = await generateFinancePdf({
      tenant: { name: "Empresa", branding: null } as never,
      total: summary,
      toBill: 0,
      trips,
      byClient: groups,
      byRoute: [],
      byDriver: [],
      byVehicle: [],
      byEquipment: [],
      periodLabel: "Todo",
      generatedAt: LATE,
    });
    const text = pdfText(pdf);
    expect(text).toContain("30 nov 2026");
    expect(text).not.toContain("2026-12-01");
    expect(text).not.toContain("Descargue el CSV para el detalle completo");
    expect(text).toContain("y 1 viaje(s) más");
  });
});
