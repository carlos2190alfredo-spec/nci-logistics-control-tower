import PDFDocument from "pdfkit/js/pdfkit.standalone";
import type {
  CustomerAccount,
  Document,
  Driver,
  Equipment,
  FileAttachment,
  ProofOfDelivery,
  ServiceType,
  Tenant,
  TenantBranding,
  Trip,
  TripEvent,
  Vehicle,
} from "@/generated/prisma";
import { customerVisibleStatus } from "@/lib/domain/state-machine";
import { logger } from "@/lib/server/logger";
import { pdfDate } from "@/lib/server/pdf-date";
import { loadPodPhotos, type PodPhotos } from "@/lib/server/pod-photos";
import { cleanSignaturePng } from "@/lib/server/signature-ink";
import { readObject } from "@/lib/server/storage";

type PodTrip = Trip & {
  tenant: Tenant & { branding: TenantBranding | null };
  customerAccount: CustomerAccount;
  serviceType: ServiceType;
  vehicle: Vehicle | null;
  equipment: Equipment | null;
  driver: Driver | null;
  proof: ProofOfDelivery | null;
  documents: Document[];
  fileAttachments: FileAttachment[];
  events: TripEvent[];
};

function collectPdf(doc: PDFKit.PDFDocument) {
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });
  return { chunks, finished };
}

const PHOTO_WIDTH = 252;
const PHOTO_HEIGHT = 189;
const PHOTO_GAP = 12;

/** Un título no queda solo al pie: si no cabe con lo primero que le sigue, empieza en la página siguiente. */
function keepTogether(doc: PDFKit.PDFDocument, height: number) {
  if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

/** Dos fotos por fila; una fila que no cabe pasa entera a la página siguiente. */
function addPhotos(doc: PDFKit.PDFDocument, { images, omitted, unreadable }: PodPhotos) {
  if (!images.length && !omitted && !unreadable) return;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const left = doc.page.margins.left;
  if (images.length) keepTogether(doc, 20 + PHOTO_HEIGHT);
  doc.fontSize(12).fillColor("#0f2d46").text("Fotos de la entrega", left);
  doc.moveDown(0.3);
  for (let index = 0; index < images.length; index += 2) {
    if (doc.y + PHOTO_HEIGHT > bottom()) doc.addPage();
    const y = doc.y;
    images.slice(index, index + 2).forEach((image, column) => {
      doc.image(image, left + column * (PHOTO_WIDTH + PHOTO_GAP), y, { fit: [PHOTO_WIDTH, PHOTO_HEIGHT], align: "center", valign: "center" });
    });
    doc.y = y + PHOTO_HEIGHT + PHOTO_GAP;
  }
  doc.fontSize(9).fillColor("#64748b");
  if (omitted) doc.text(`Hay ${omitted} foto(s) más: se ven en el sistema.`, left);
  if (unreadable) doc.text(`${unreadable} foto(s) no se pudieron incluir en este documento.`, left);
  doc.moveDown();
}

/**
 * Va dentro del margen inferior de la última página: como texto corrido, con la página llena quedaba sola en una
 * hoja más. Se quita el margen mientras se escribe para que pdfkit no salte de página.
 */
function addFooter(doc: PDFKit.PDFDocument) {
  const { bottom } = doc.page.margins;
  doc.page.margins.bottom = 0;
  doc.fontSize(8).fillColor("#64748b").text(`Generado: ${pdfDate(new Date())}`, doc.page.margins.left, doc.page.height - 34, { lineBreak: false });
  doc.page.margins.bottom = bottom;
}

const PNG_MIN_BYTES = 200;

/**
 * Valida que la firma sea un data URL PNG plausible. Rechaza SVGs, JPEGs,
 * data URLs vacíos o payloads menores al mínimo esperado (evita "firmas"
 * de 1 píxel u otros abusos).
 */
function isValidSignatureDataUrl(input: string | null | undefined): input is string {
  if (!input) return false;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(input);
  if (!match) return false;
  const bytes = Buffer.byteLength(match[1], "base64");
  return bytes >= PNG_MIN_BYTES;
}

export async function generateProofOfDeliveryPdf(trip: PodTrip) {
  const photos = await loadPodPhotos(trip);
  const doc = new PDFDocument({ margin: 48, size: "LETTER" });
  const { finished } = collectPdf(doc);
  const branding = trip.tenant.branding;
  const proof = trip.proof;

  // Logotipo de la empresa (ADR-086). Si no se puede leer, el comprobante sale sin él: nunca se bloquea por esto.
  if (branding?.logoKey) {
    try {
      // La versión `standalone` de pdfkit no reconoce un Buffer de Node: se le pasa como data URL.
      const logo = (await readObject(branding.logoKey)).toString("base64");
      doc.image(`data:${branding.logoMime};base64,${logo}`, 48, doc.y, { fit: [120, 48] });
      doc.y += 56;
    } catch (error) {
      logger.warn("logo embed failed", { tripId: trip.id, error: error instanceof Error ? error.message : "unknown" });
    }
  }
  doc.fontSize(18).fillColor("#0f2d46").text(branding?.wordmark ?? trip.tenant.name);
  // Datos de la empresa que edita en Configuración; lo que no se haya escrito no aparece.
  const company = [
    ["Razón social", trip.tenant.legalName],
    ["RUC", trip.tenant.taxId],
    ["Teléfono", branding?.phone],
    ["Dirección", branding?.address],
  ].filter(([, value]) => value);
  doc.fontSize(9).fillColor("#334155");
  for (const [label, value] of company) doc.text(`${label}: ${value}`);
  doc.fontSize(9).fillColor("#64748b").text("Tecnología desarrollada por NCI Automation");
  doc.moveDown();

  doc.fontSize(15).fillColor("#0f172a").text("Prueba de entrega");
  doc.moveDown(0.5);
  doc.fontSize(10).fillColor("#334155");
  doc.text(`Referencia: ${trip.reference}`);
  doc.text(`Cliente: ${trip.customerAccount.name}`);
  doc.text(`Tipo de servicio: ${trip.serviceType.name}`);
  doc.text(`Origen: ${trip.origin}`);
  doc.text(`Destino: ${trip.destination}`);
  doc.text(`Fecha programada: ${pdfDate(trip.scheduledAt)}`);
  const withPlate = (unit: { code: string; plate: string | null } | null) =>
    unit ? [unit.code, unit.plate ? `Placa ${unit.plate}` : null].filter(Boolean).join(" · ") : "No asignado";
  doc.text(`Vehículo: ${withPlate(trip.vehicle)}`);
  doc.text(`Equipo: ${withPlate(trip.equipment)}`);
  doc.text(`Conductor: ${trip.driver?.name ?? "No asignado"}`);
  doc.moveDown();

  doc.fontSize(12).fillColor("#0f2d46").text("Entrega");
  doc.fontSize(10).fillColor("#334155");
  doc.text(`Receptor: ${proof?.receiverName ?? "Pendiente"}`);
  doc.text(`Entregado: ${proof ? pdfDate(proof.deliveredAt) : "Pendiente"}`);
  doc.text(`Observación: ${proof?.observation ?? "Sin observación"}`);
  doc.moveDown();

  // Título, recuadro de la firma y su pie.
  keepTogether(doc, 130);
  doc.fontSize(12).fillColor("#0f2d46").text("Firma del receptor");
  if (proof && isValidSignatureDataUrl(proof.signatureSvg)) {
    try {
      const image = await cleanSignaturePng(proof.signatureSvg);
      if (!image) throw new Error("signature image is not readable");
      const y = doc.y;
      doc.rect(48, y, 260, 90).stroke("#dce3ee");
      doc.image(image, 52, y + 4, { fit: [252, 82] });
      doc.moveDown();
      doc.y = y + 96;
      const signedAt = pdfDate(proof.approvedAt ?? proof.deliveredAt);
      doc.fontSize(9).fillColor("#64748b").text(
        // La hora en español ya termina en punto («a. m.»): no se añade otro.
        `Firma capturada digitalmente por ${proof.receiverName} el ${signedAt}${signedAt.endsWith(".") ? "" : "."}`,
      );
    } catch (error) {
      logger.warn("signature embed failed", { tripId: trip.id, error: error instanceof Error ? error.message : "unknown" });
      doc.fontSize(10).fillColor("#b91c1c").text("Firma capturada pero no representable en PDF; ver evidencia adjunta.");
    }
  } else {
    doc.fontSize(10).fillColor("#b45309").text("Sin firma válida capturada en dispositivo del conductor.");
  }
  doc.moveDown();

  const availableKeys = new Set(
    trip.fileAttachments
      .filter((fa) => fa.status === "AVAILABLE")
      .map((fa) => fa.objectKey)
      .filter(Boolean),
  );
  const customerDocs = trip.documents.filter((d) => {
    if (d.visibility !== "CUSTOMER_VISIBLE") return false;
    if (!d.uploadedById) return true;
    return availableKeys.has(d.objectKey);
  });
  doc.fontSize(12).fillColor("#0f2d46").text("Evidencias autorizadas");
  if (customerDocs.length === 0) {
    doc.fontSize(10).fillColor("#334155").text("Sin evidencias autorizadas.");
  } else {
    customerDocs.forEach((document) => {
      doc.fontSize(10).fillColor("#334155").text(`- ${document.filename} (${document.mimeType})`);
    });
  }
  doc.moveDown();

  addPhotos(doc, photos);

  keepTogether(doc, 44);
  doc.fontSize(12).fillColor("#0f2d46").text("Línea de tiempo", doc.page.margins.left);
  // El documento es para el cliente: solo sus eventos visibles y con los nombres que ve en el portal (COD-10).
  trip.events
    .filter((event) => event.visibleToCustomer)
    .forEach((event) => {
      doc.fontSize(9).fillColor("#334155").text(`${pdfDate(event.createdAt)} - ${customerVisibleStatus[event.toStatus]} - ${event.note ?? ""}`);
    });
  addFooter(doc);
  doc.end();

  return finished;
}

/** Expuesto para pruebas: mismo criterio que el generador. */
export { isValidSignatureDataUrl };
