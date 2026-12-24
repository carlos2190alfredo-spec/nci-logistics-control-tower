import { describe, expect, it } from "vitest";
import { pdfText } from "@/lib/server/pdf-text";
import { generateProofOfDeliveryPdf, isValidSignatureDataUrl } from "@/lib/server/pod-pdf";
import { signatureHasInk, SIGNATURE_MAX_BYTES } from "@/lib/server/signature-ink";
import { validateUploadedFile } from "@/lib/server/storage";
import { demoDeliveryPhoto, demoSignaturePng } from "./demo-evidence";

const pdfTrip = (signatureSvg: string) =>
  ({
    reference: "DEMO-TR-0007",
    origin: "Colón",
    destination: "Balboa",
    scheduledAt: new Date(),
    tenant: { name: "Empresa Demo", branding: null },
    customerAccount: { name: "Cliente Demo" },
    serviceType: { name: "Carga" },
    vehicle: null,
    equipment: null,
    driver: null,
    proof: { receiverName: "Receptor Demo", observation: null, deliveredAt: new Date(), approvedAt: null, signatureSvg },
    documents: [],
    fileAttachments: [],
    events: [],
  }) as unknown as Parameters<typeof generateProofOfDeliveryPdf>[0];

describe("datos ficticios de la entrega de demostración", () => {
  it("la firma es un PNG con trazos que la app acepta", async () => {
    const signature = await demoSignaturePng();
    expect(isValidSignatureDataUrl(signature)).toBe(true);
    expect(await signatureHasInk(signature)).toBe(true);
    expect(Buffer.byteLength(signature.split(",")[1], "base64")).toBeLessThan(SIGNATURE_MAX_BYTES);
  });

  it("el PDF de entrega la dibuja", async () => {
    const pdf = await generateProofOfDeliveryPdf(pdfTrip(await demoSignaturePng()));
    expect(pdfText(pdf)).toContain("Firma capturada digitalmente por Receptor Demo");
    expect(pdfText(pdf)).not.toContain("Sin firma válida");
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
  });

  it("el pie de la firma termina con un solo punto («a. m.» ya trae el suyo)", async () => {
    const pdf = await generateProofOfDeliveryPdf(pdfTrip(await demoSignaturePng()));
    const caption = pdfText(pdf).split("\n").find((line) => line.startsWith("Firma capturada"));
    expect(caption).toMatch(/[^.]\.$/);
  });

  it("la foto pasa la misma validación que una subida del conductor", async () => {
    const photo = await demoDeliveryPhoto("DEMO-TR-0007");
    const validated = await validateUploadedFile(new File([new Uint8Array(photo)], "foto.jpg", { type: "image/jpeg" }));
    expect(validated.mimeType).toBe("image/jpeg");
  });
});
