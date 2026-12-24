/**
 * Evidencia ficticia de las entregas que siembra `prisma/seed.ts`: una foto y una firma generadas aquí, sin datos de
 * nadie. La foto pasa por la misma validación, cuarentena, revisión y publicación que la del conductor, así que en la
 * demostración la entrega se puede aprobar (ADR-077) y su PDF lleva la firma. Repetirlo no duplica nada.
 */
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import type { PrismaClient, TenantRole, TripStatus } from "../../src/generated/prisma";
import { EVIDENCE_DOCUMENT_VISIBILITY, POD_MIME_TYPE, releasedProofPhotoIds } from "@/lib/domain/proof-evidence";
import { processUploadThroughPipeline } from "@/lib/server/file-pipeline";
import { CDR_RELEASE_ENV } from "@/lib/server/image-cdr";
import { generateProofOfDeliveryPdf } from "@/lib/server/pod-pdf";
import { getStorageBucket, getStorageClient, uploadBuffer, validateUploadedFile } from "@/lib/server/storage";

const PHOTO_NAME = "foto-entrega-demo.jpg";

/** Trazo inventado, con el fondo, el color y el tamaño del recuadro de firma de la app. */
export async function demoSignaturePng(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120">
    <rect width="360" height="120" fill="#ffffff"/>
    <path d="M28 82 C 46 24, 74 20, 70 58 S 52 108, 92 70 S 128 40, 132 68 S 150 86, 170 60 C 182 44, 196 42, 190 66 S 214 82, 236 56 S 262 50, 266 68 S 300 74, 332 46 M 60 96 C 140 86, 230 90, 318 80"
      fill="none" stroke="#10233b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Dibujo de un contenedor entregado, rotulado como ficticio. */
export async function demoDeliveryPhoto(reference: string): Promise<Buffer> {
  const label = reference.replace(/[^\w-]/g, "");
  const ribs = Array.from({ length: 17 }, (_, i) => `<rect x="${230 + i * 30}" y="250" width="10" height="240" fill="#1e40af"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640">
    <rect width="960" height="640" fill="#bfdbfe"/>
    <rect y="480" width="960" height="160" fill="#64748b"/>
    <rect x="200" y="230" width="560" height="280" fill="#1d4ed8" stroke="#0f2d46" stroke-width="8"/>
    ${ribs}
    <rect x="70" y="420" width="90" height="90" fill="#d97706" stroke="#78350f" stroke-width="5"/>
    <rect x="800" y="440" width="70" height="70" fill="#d97706" stroke="#78350f" stroke-width="5"/>
    <g font-family="Arial, Helvetica, sans-serif" text-anchor="middle" font-weight="bold">
      <text x="480" y="90" font-size="40" fill="#0f2d46">IMAGEN FICTICIA DE DEMOSTRACIÓN</text>
      <text x="480" y="150" font-size="32" fill="#0f2d46">Entrega ${label}</text>
    </g>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}

async function objectExists(objectKey: string) {
  try {
    await getStorageClient().send(new HeadObjectCommand({ Bucket: getStorageBucket(), Key: objectKey }));
    return true;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}

/** Siempre filtrado por empresa: con el id de un viaje de otra no se encuentra nada y no se escribe nada. */
const loadTrip = (db: PrismaClient, tenantId: string, tripId: string) =>
  db.trip.findFirst({
    where: { id: tripId, tenantId },
    include: {
      tenant: { include: { branding: true } },
      customerAccount: true,
      serviceType: true,
      vehicle: true,
      equipment: true,
      driver: true,
      proof: true,
      documents: true,
      fileAttachments: true,
      events: { orderBy: { createdAt: "asc" } },
    },
  });

type DemoTrip = NonNullable<Awaited<ReturnType<typeof loadTrip>>>;

async function memberId(db: PrismaClient, tenantId: string, roles: TenantRole[]) {
  for (const role of roles) {
    const member = await db.tenantMembership.findFirst({ where: { tenantId, role, active: true }, orderBy: { createdAt: "asc" } });
    if (member) return member.userId;
  }
  return undefined;
}

async function ensurePhoto(db: PrismaClient, trip: DemoTrip & { proof: NonNullable<DemoTrip["proof"]> }) {
  const { tenantId, proof } = trip;
  const approved = proof.status === "APPROVED";
  const objectKey = `tenants/${trip.tenant.slug}/trips/${trip.reference}/evidence/demo-${proof.id}-${PHOTO_NAME}`;
  const own = trip.documents.find((document) => document.objectKey === objectKey);
  const released = releasedProofPhotoIds(proof.id, trip.documents, trip.fileAttachments);
  // Si alguien ya adjuntó una foto real durante un ensayo, esa vale.
  if (released.some((id) => id !== own?.id)) return;
  if (own && released.includes(own.id) && (await objectExists(objectKey))) return;

  // Restos de una siembra a medias o de un almacén borrado: se rehacen solo las filas de esta foto.
  await db.document.deleteMany({ where: { tenantId, tripId: trip.id, objectKey } });
  await db.fileAttachment.deleteMany({ where: { tenantId, tripId: trip.id, quarantineKey: `quarantine/${objectKey}` } });

  const photo = await demoDeliveryPhoto(trip.reference);
  const file = await validateUploadedFile(new File([new Uint8Array(photo)], PHOTO_NAME, { type: "image/jpeg" }));
  const uploadedById = await memberId(db, tenantId, ["DRIVER", "TENANT_OWNER"]);
  const result = await processUploadThroughPipeline(
    {
      tenantId,
      tripId: trip.id,
      proofId: proof.id,
      uploadedById,
      filename: file.filename,
      mimeType: file.mimeType,
      buffer: file.buffer,
      targetKey: objectKey,
    },
    // Sin antivirus en la máquina, esta imagen (generada aquí mismo) se libera reconstruida (ADR-054). Solo cambia
    // esta llamada: las subidas de la app siguen la configuración de su entorno.
    { env: { ...process.env, [CDR_RELEASE_ENV]: "true" } },
  );
  if (!result.objectKey) throw new Error(`La foto de demostración de ${trip.reference} no quedó liberada (${result.verdict}).`);

  await db.document.create({
    data: {
      tenantId,
      customerAccountId: trip.customerAccountId,
      tripId: trip.id,
      proofId: proof.id,
      filename: file.filename,
      mimeType: file.mimeType,
      sizeBytes: result.sizeBytes,
      bucket: getStorageBucket(),
      objectKey: result.objectKey,
      // Como en la app: interna hasta la aprobación; en la ya aprobada, publicada.
      visibility: approved ? "CUSTOMER_VISIBLE" : EVIDENCE_DOCUMENT_VISIBILITY,
      uploadedById,
    },
  });
}

/** El comprobante de la entrega ya aprobada, con el mismo generador y la misma clave que `approveProofAction`. */
async function ensurePod(db: PrismaClient, trip: DemoTrip) {
  const objectKey = `tenants/${trip.tenant.slug}/trips/${trip.reference}/pod/${trip.reference}-pod.pdf`;
  const existing = trip.documents.find((document) => document.objectKey === objectKey);
  if (existing && (await objectExists(objectKey))) return;

  const pdf = await generateProofOfDeliveryPdf(trip);
  await uploadBuffer({ objectKey, body: pdf, contentType: POD_MIME_TYPE });
  if (existing) {
    await db.document.update({ where: { id: existing.id }, data: { sizeBytes: pdf.length } });
    return;
  }
  await db.document.create({
    data: {
      tenantId: trip.tenantId,
      customerAccountId: trip.customerAccountId,
      tripId: trip.id,
      proofId: trip.proof!.id,
      filename: `${trip.reference}-pod.pdf`,
      mimeType: POD_MIME_TYPE,
      sizeBytes: pdf.length,
      bucket: getStorageBucket(),
      objectKey,
      visibility: "CUSTOMER_VISIBLE",
      uploadedById: await memberId(db, trip.tenantId, ["OPERATIONS_MANAGER", "TENANT_OWNER"]),
    },
  });
}

/**
 * Repetir el seed devuelve los viajes de demostración a su estado inicial, menos los que tienen una entrega hecha por
 * una persona en un ensayo: devolverlos la dejaría guardada pero sin poder revisarse.
 */
export async function keepsDemoTripStatus(
  db: PrismaClient,
  { tenantId, reference, seedStatus }: { tenantId: string; reference: string; seedStatus: TripStatus },
): Promise<boolean> {
  // El seed solo crea entregas en los viajes que nacen cerrados o con la evidencia enviada; los cerrados los repone.
  if (seedStatus === "CLOSED") return false;
  const proof = await db.proofOfDelivery.findFirst({ where: { tenantId, trip: { tenantId, reference } }, select: { status: true } });
  if (!proof) return false;
  // La entrega pendiente que trae el propio seed sí vuelve a «Evidencia enviada».
  return !(seedStatus === "EVIDENCE_SUBMITTED" && proof.status === "SUBMITTED");
}

/** Deja lista la prueba de entrega de un viaje sembrado. Las rechazadas se respetan: esperan una foto nueva. */
export async function ensureDemoDeliveryEvidence(db: PrismaClient, { tenantId, tripId }: { tenantId: string; tripId: string }) {
  let trip = await loadTrip(db, tenantId, tripId);
  if (!trip?.proof || trip.proof.status === "REJECTED") return;

  // Las bases sembradas antes traían la firma en SVG, que el PDF no dibuja.
  if (trip.proof.signatureSvg.startsWith("<svg")) {
    await db.proofOfDelivery.updateMany({ where: { id: trip.proof.id, tenantId }, data: { signatureSvg: await demoSignaturePng() } });
    trip = (await loadTrip(db, tenantId, tripId))!;
  }

  await ensurePhoto(db, { ...trip, proof: trip.proof! });
  if (trip.proof!.status === "APPROVED" && trip.proofReady) await ensurePod(db, (await loadTrip(db, tenantId, tripId))!);
}
