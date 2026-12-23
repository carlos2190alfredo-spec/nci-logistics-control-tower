/**
 * Comprobantes de entrega que se generaron sin la firma (regresión del PR #33, corregida en el #40). El PDF se guarda
 * al aprobar, así que hay que volver a generarlo. Lo usa `scripts/regenerate-unsigned-pods.ts`, una sola vez.
 */
import type { PrismaClient } from "@/generated/prisma";
import { pdfText } from "@/lib/server/pdf-text";
import { generateProofOfDeliveryPdf } from "@/lib/server/pod-pdf";

/** Del despliegue del #33 al del #40 (UTC), según los estados de Vercel en GitHub. */
export const UNSIGNED_POD_WINDOW = { from: new Date("2026-12-23T06:16:56Z"), to: new Date("2026-12-23T14:26:20Z") };

export type PodStorage = {
  read: (objectKey: string) => Promise<Buffer>;
  write: (objectKey: string, body: Buffer) => Promise<void>;
};

export type PodVerdict = "sin-firma" | "correcto" | "sin-trazos" | "ilegible";

export type PodCandidate = {
  tenantId: string;
  tenantSlug: string;
  tripId: string;
  tripReference: string;
  approvedAt: Date;
  documentId: string | null;
  objectKey: string;
  verdict: PodVerdict;
};

export type PodResult = { status: "regenerado" | "no-regenerable"; backupKey?: string };

const FAILED_SIGNATURE = "Firma capturada pero no representable";
const DRAWN_SIGNATURE = "Firma capturada digitalmente";

const podKey = (tenantSlug: string, reference: string) => `tenants/${tenantSlug}/trips/${reference}/pod/${reference}-pod.pdf`;

const backupKeyFor = (objectKey: string) => objectKey.replace(/\.pdf$/, ".sin-firma.pdf");

/** Lee el PDF guardado de cada prueba aprobada en la ventana y dice cómo quedó su firma. No escribe nada. */
export async function findApprovedPods(db: PrismaClient, storage: PodStorage, window: { from: Date; to: Date }): Promise<PodCandidate[]> {
  const proofs = await db.proofOfDelivery.findMany({
    where: { status: "APPROVED", approvedAt: { gte: window.from, lt: window.to } },
    orderBy: { approvedAt: "asc" },
    select: { id: true, tenantId: true, approvedAt: true, trip: { select: { id: true, reference: true, tenant: { select: { slug: true } } } } },
  });

  const candidates: PodCandidate[] = [];
  for (const proof of proofs) {
    const objectKey = podKey(proof.trip.tenant.slug, proof.trip.reference);
    const document = await db.document.findFirst({
      where: { tenantId: proof.tenantId, proofId: proof.id, objectKey },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    let verdict: PodVerdict = "ilegible";
    if (document) {
      try {
        const text = pdfText(await storage.read(objectKey));
        if (text.includes(FAILED_SIGNATURE)) verdict = "sin-firma";
        else if (text.includes(DRAWN_SIGNATURE)) verdict = "correcto";
        else if (text) verdict = "sin-trazos";
      } catch {
        verdict = "ilegible";
      }
    }
    candidates.push({
      tenantId: proof.tenantId,
      tenantSlug: proof.trip.tenant.slug,
      tripId: proof.trip.id,
      tripReference: proof.trip.reference,
      approvedAt: proof.approvedAt!,
      documentId: document?.id ?? null,
      objectKey,
      verdict,
    });
  }
  return candidates;
}

/**
 * Vuelve a generar un comprobante «sin-firma» con lo que había al aprobarlo, guarda una copia del anterior y lo
 * sustituye en la misma clave. Si la firma guardada tampoco se puede dibujar ahora, no escribe nada.
 */
export async function regeneratePod(db: PrismaClient, storage: PodStorage, candidate: PodCandidate): Promise<PodResult> {
  if (candidate.verdict !== "sin-firma" || !candidate.documentId) throw new Error("Solo se regenera un comprobante sin firma.");

  const trip = await db.trip.findFirstOrThrow({
    where: { id: candidate.tripId, tenantId: candidate.tenantId },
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

  const pdf = await generateProofOfDeliveryPdf({
    ...trip,
    // Como al aprobar: sin lo que llegó después ni el propio comprobante.
    documents: trip.documents.filter((document) => document.objectKey !== candidate.objectKey && document.createdAt <= candidate.approvedAt),
    events: trip.events.filter((event) => event.createdAt < candidate.approvedAt && event.toStatus !== "EVIDENCE_APPROVED"),
  });
  if (!pdfText(pdf).includes(DRAWN_SIGNATURE)) return { status: "no-regenerable" };

  const previous = await storage.read(candidate.objectKey);
  const backupKey = backupKeyFor(candidate.objectKey);
  await storage.write(backupKey, previous);
  await storage.write(candidate.objectKey, pdf);
  await db.$transaction([
    db.document.update({ where: { id: candidate.documentId }, data: { sizeBytes: pdf.length } }),
    db.auditLog.create({
      data: {
        tenantId: candidate.tenantId,
        actorRole: "SYSTEM",
        action: "proof.pod.regenerate",
        entity: "Document",
        entityId: candidate.documentId,
        before: { sizeBytes: previous.length, backupKey },
        after: { sizeBytes: pdf.length, tripId: candidate.tripId },
      },
    }),
  ]);
  return { status: "regenerado", backupKey };
}
