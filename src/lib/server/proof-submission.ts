/**
 * Registrar la entrega (receptor, firma, observación y fotos). SIN "use server": lo usan la acción de servidor
 * (`submitProofAction`) y la ruta que recibe las entregas guardadas en el teléfono (ADR-093), para que las dos apliquen
 * exactamente las mismas comprobaciones. Quien llama ya resolvió empresa, sesión y permiso `tenant.evidence.submit`.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, TenantRole, TripStatus } from "@/generated/prisma";
import { EVIDENCE_SUBMITTABLE_STATUSES, customerVisibleStatus } from "@/lib/domain/state-machine";
import { EVIDENCE_DOCUMENT_VISIBILITY } from "@/lib/domain/proof-evidence";
import { toRecordId } from "@/lib/ids";
import { tripStatusLabel } from "@/lib/ui/status";
import { StaleStateError } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { getDb } from "@/lib/server/db";
import { processUploadThroughPipeline, quarantineKeyFor } from "@/lib/server/file-pipeline";
import { linkPreviousDriverEvidence } from "@/lib/server/late-evidence";
import { logger } from "@/lib/server/logger";
import { signatureHasInk } from "@/lib/server/signature-ink";
import { getStorageBucket, isValidSignaturePng, UploadRejectedError, validateUploadedFile } from "@/lib/server/storage";
import { sendLocalNotification } from "@/lib/providers/notifications";

export type DeliveryContext = {
  tenant: { id: string; slug: string };
  userId: string;
  role: TenantRole;
};

export type DeliveryInput = {
  tripId: string;
  receiverName: string;
  observation: string;
  signatureData: string;
  evidenceFile: File | null;
  availablePhotoIds: string[];
};

/** Lo propio de una entrega enviada desde la cola del teléfono. */
export type QueuedDelivery = {
  /** Clave del envío: el archivo se guarda siempre con el mismo nombre para que un reintento no lo duplique. */
  key: string;
  /** Cuándo se firmó, si fue hace rato; `null` usa la hora del servidor. */
  deliveredAt: Date | null;
  /** Corre en la misma transacción que mueve el viaje. */
  onAccepted: (tx: Prisma.TransactionClient, proofId: string) => Promise<void>;
};

export type DeliveryRefusal =
  | "TRIP_NOT_FOUND"
  | "NOT_ASSIGNED"
  | "TRIP_STATUS"
  | "ALREADY_APPROVED"
  | "ALREADY_SUBMITTED"
  | "RECEIVER_NAME"
  | "SIGNATURE"
  | "FILE_REJECTED"
  | "NO_EVIDENCE"
  | "FILE_INFECTED"
  | "STALE";

export type DeliveryOutcome = { ok: true; proofId: string } | { ok: false; code: DeliveryRefusal; message: string };

const refuse = (code: DeliveryRefusal, message: string): DeliveryOutcome => ({ ok: false, code, message });

const ALREADY_SUBMITTED_MESSAGE = "Este viaje ya tiene una entrega registrada y está en revisión.";

/** Los campos del formulario de entrega, iguales para la acción y para la ruta. */
export function readDeliveryForm(formData: FormData): DeliveryInput {
  const evidenceFile = formData.get("evidenceFile");
  return {
    tripId: toRecordId(formData.get("tripId")),
    receiverName: String(formData.get("receiverName") ?? "").trim(),
    observation: String(formData.get("observation") ?? ""),
    signatureData: String(formData.get("signatureData") ?? ""),
    evidenceFile: evidenceFile instanceof File && evidenceFile.size > 0 ? evidenceFile : null,
    availablePhotoIds: String(formData.get("availablePhotoIds") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .map(toRecordId),
  };
}

/** Claves de las fotos capturadas que cumplen la regla de ADR-077: imagen de ESTE viaje, liberada y sin rechazo. */
async function releasedCapturedPhotoKeys(
  client: Pick<Prisma.TransactionClient, "fileAttachment">,
  tenantId: string,
  tripId: string,
  attachmentIds: string[],
): Promise<string[]> {
  if (!attachmentIds.length) return [];
  const files = await client.fileAttachment.findMany({
    where: { id: { in: attachmentIds }, tenantId, tripId, status: "AVAILABLE", rejectedAt: null, mimeType: { startsWith: "image/" } },
    select: { objectKey: true },
  });
  return files.map((file) => file.objectKey).filter((key): key is string => Boolean(key));
}

export async function submitDelivery(ctx: DeliveryContext, input: DeliveryInput, queued?: QueuedDelivery): Promise<DeliveryOutcome> {
  const { tenant, userId, role } = ctx;
  const { receiverName, observation, signatureData, evidenceFile, availablePhotoIds } = input;
  const db = getDb();
  const trip = await db.trip.findFirst({ where: { id: input.tripId, tenantId: tenant.id }, include: { proof: true } });
  if (!trip) return refuse("TRIP_NOT_FOUND", "El viaje no existe o no pertenece a esta empresa.");

  const driver = await db.driver.findFirst({ where: { tenantId: tenant.id, userId } });
  if (role === "DRIVER" && trip.driverId !== driver?.id) return refuse("NOT_ASSIGNED", "Este viaje no está asignado a usted.");
  if (!EVIDENCE_SUBMITTABLE_STATUSES.includes(trip.status)) {
    return refuse("TRIP_STATUS", `No se puede registrar evidencia con el viaje en "${tripStatusLabel[trip.status]}".`);
  }
  if (trip.proof?.status === "APPROVED") return refuse("ALREADY_APPROVED", "La evidencia de este viaje ya fue aprobada.");
  // Lo guardado sin señal no pisa una entrega que entró mientras tanto.
  if (queued && trip.status === "EVIDENCE_SUBMITTED" && trip.proof?.status === "SUBMITTED") {
    return refuse("ALREADY_SUBMITTED", ALREADY_SUBMITTED_MESSAGE);
  }
  if (!receiverName) return refuse("RECEIVER_NAME", "Escriba el nombre de quien recibe la carga.");
  if (receiverName.length < 2) return refuse("RECEIVER_NAME", "Escriba el nombre completo de quien recibe la carga.");
  if (!isValidSignaturePng(signatureData) || !(await signatureHasInk(signatureData))) {
    return refuse("SIGNATURE", "El receptor debe firmar en el recuadro antes de enviar la evidencia.");
  }
  // El archivo es opcional solo si la entrega se queda con alguna foto capturada que ya se pueda abrir (ADR-082).
  let validated: Awaited<ReturnType<typeof validateUploadedFile>> | null = null;
  if (evidenceFile) {
    try {
      validated = await validateUploadedFile(evidenceFile);
    } catch (error) {
      if (error instanceof UploadRejectedError) return refuse("FILE_REJECTED", error.message);
      throw error;
    }
  } else {
    const keys = await releasedCapturedPhotoKeys(db, tenant.id, trip.id, availablePhotoIds);
    const usable = keys.length
      ? await db.document.count({
          where: {
            tenantId: tenant.id,
            tripId: trip.id,
            objectKey: { in: keys },
            OR: [{ proofId: null }, ...(trip.proof ? [{ proofId: trip.proof.id }] : [])],
          },
        })
      : 0;
    if (!usable) {
      return refuse("NO_EVIDENCE", "Adjunte una fotografía o documento de evidencia, o capture una foto y espere a que diga «Listo».");
    }
  }

  // DB-11: enviar, aprobar y rechazar toman las filas en el mismo orden (prueba y después viaje). Una aprobación
  // en curso termina primero y aquí se ve; nada se sobrescribe sobre una evidencia ya aprobada.
  const saved = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM proofs_of_delivery WHERE trip_id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const [locked] = await tx.$queryRaw<{ status: TripStatus }[]>`
      SELECT status FROM trips WHERE id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR UPDATE`;
    const before = await tx.proofOfDelivery.findUnique({
      where: { tripId: trip.id },
      select: { receiverName: true, observation: true, status: true },
    });
    if (before?.status === "APPROVED" || !locked || !EVIDENCE_SUBMITTABLE_STATUSES.includes(locked.status)) return null;
    if (queued && locked.status === "EVIDENCE_SUBMITTED" && before?.status === "SUBMITTED") return null;
    const proof = await tx.proofOfDelivery.upsert({
      where: { tripId: trip.id },
      create: {
        tenantId: tenant.id,
        tripId: trip.id,
        receiverName,
        observation,
        signatureSvg: signatureData,
        status: "SUBMITTED",
        ...(queued?.deliveredAt ? { deliveredAt: queued.deliveredAt } : {}),
      },
      // COD-22: el estado y el motivo de rechazo cambian solo cuando el archivo ya subió.
      update: { receiverName, observation, signatureSvg: signatureData },
    });
    return { proof, before };
  });
  if (!saved) return refuse("STALE", "La evidencia o el viaje cambiaron mientras enviaba. Recargue la página.");
  const { proof, before } = saved;

  if (validated) {
    const { filename, buffer, mimeType } = validated;
    const unique = queued ? `delivery-${queued.key}` : `${Date.now()}-${randomUUID().slice(0, 8)}`;
    const targetKey = `tenants/${tenant.slug}/trips/${trip.reference}/evidence/${unique}-${filename}`;
    // Un reintento de la misma entrega no vuelve a subir el archivo que un intento cortado ya dejó en el servidor.
    const previous = queued
      ? await db.fileAttachment.findFirst({
          where: { tenantId: tenant.id, tripId: trip.id, quarantineKey: quarantineKeyFor(targetKey) },
          orderBy: { createdAt: "desc" },
          select: { id: true, status: true, objectKey: true },
        })
      : null;
    const infected = "El archivo fue bloqueado por el antivirus. Capture otra fotografía.";

    if (previous && (previous.status === "INFECTED" || previous.status === "REJECTED")) {
      return refuse("FILE_INFECTED", infected);
    }
    if (previous?.objectKey) {
      // Se publicó pero pudo cortarse antes de crear el documento. Si ya existe, no se crea otro.
      const { publishPromotedDocument } = await import("@/lib/server/cron-maintenance");
      await publishPromotedDocument(previous.id, previous.objectKey);
    } else if (!previous || !["QUARANTINE", "PENDING_SCAN", "CLEAN"].includes(previous.status)) {
      const pipelineResult = await processUploadThroughPipeline({
        tenantId: tenant.id,
        tripId: trip.id,
        proofId: proof.id,
        uploadedById: userId,
        filename,
        mimeType,
        buffer,
        targetKey,
      });

      if (pipelineResult.verdict === "INFECTED") {
        logger.warn("infected evidence file rejected", {
          tenantId: tenant.id,
          tripId: trip.id,
          fileAttachmentId: pipelineResult.fileAttachmentId,
        });
        return refuse("FILE_INFECTED", infected);
      }
      if (pipelineResult.objectKey) {
        await db.document.create({
          data: {
            tenantId: tenant.id,
            customerAccountId: trip.customerAccountId,
            tripId: trip.id,
            proofId: proof.id,
            filename,
            mimeType: mimeType,
            sizeBytes: pipelineResult.sizeBytes,
            bucket: getStorageBucket(),
            objectKey: pipelineResult.objectKey,
            // La evidencia del conductor no es visible al cliente hasta que operaciones
            // la apruebe (approveProofAction la publica junto con el POD).
            visibility: EVIDENCE_DOCUMENT_VISIBILITY,
            uploadedById: userId,
          },
        });
      }
    }
    // En cuarentena y sin publicar: la tarea programada lo termina y crea el documento (ADR-054).
  }

  if (availablePhotoIds.length > 0) {
    const validAttachments = await db.fileAttachment.findMany({
      where: {
        id: { in: availablePhotoIds },
        tenantId: tenant.id,
        tripId: trip.id,
        status: "AVAILABLE",
        // CR-01: una foto que operaciones ya rechazó no vuelve a ligarse aunque el teléfono la siga enviando.
        rejectedAt: null,
      },
      select: { objectKey: true },
    });
    const objectKeys = validAttachments.map((a) => a.objectKey).filter(Boolean) as string[];
    if (objectKeys.length > 0) {
      await db.document.updateMany({
        where: {
          tenantId: tenant.id,
          tripId: trip.id,
          objectKey: { in: objectKeys },
          proofId: null,
        },
        // Al ligarlas a la prueba quedan en revision: INTERNAL hasta la aprobacion.
        data: { proofId: proof.id, visibility: EVIDENCE_DOCUMENT_VISIBILITY },
      });
    }
  }

  await linkPreviousDriverEvidence(tenant.id, trip.id, proof.id);

  // Una entrega guardada sin señal no vuelve a mover un viaje que otra ya dejó en revisión.
  const movable = EVIDENCE_SUBMITTABLE_STATUSES.filter((status) => !queued || trip.status === "EVIDENCE_SUBMITTED" || status !== "EVIDENCE_SUBMITTED");
  let submitted = true;
  try {
    await db.$transaction(async (tx) => {
      // DB-11: si la aprobaron mientras subía el archivo, no vuelve a «En revisión».
      const claimed = await tx.proofOfDelivery.updateMany({
        where: { id: proof.id, tenantId: tenant.id, status: { not: "APPROVED" } },
        data: { status: "SUBMITTED", rejectionReason: null },
      });
      const moved = await tx.trip.updateMany({
        // ADR-072: si al conductor le quitaron el viaje mientras subía, su envío no lo mueve.
        where: { id: trip.id, tenantId: tenant.id, status: { in: movable }, ...(role === "DRIVER" ? { driverId: driver?.id } : {}) },
        data: {
          status: "EVIDENCE_SUBMITTED",
          customerVisibleStatus: customerVisibleStatus.EVIDENCE_SUBMITTED,
        },
      });
      if (claimed.count === 0 || moved.count === 0) throw new StaleStateError();
      if (!validated) {
        // Sin archivo, la foto tiene que haber quedado ligada: operaciones pudo rechazarla entretanto.
        const keys = await releasedCapturedPhotoKeys(tx, tenant.id, trip.id, availablePhotoIds);
        const linked = await tx.document.count({
          where: { tenantId: tenant.id, tripId: trip.id, proofId: proof.id, objectKey: { in: keys } },
        });
        if (!linked) throw new StaleStateError();
      }
      await tx.tripEvent.create({
        data: {
          tenantId: tenant.id,
          tripId: trip.id,
          actorId: userId,
          fromStatus: trip.status,
          toStatus: "EVIDENCE_SUBMITTED",
          note: "Evidencia y firma registradas.",
          visibleToCustomer: true,
        },
      });
      await audit({
        tenantId: tenant.id,
        actorId: userId,
        actorRole: role,
        action: "proof.submit",
        entity: "ProofOfDelivery",
        entityId: proof.id,
        before: before ?? undefined,
        after: proof,
      }, tx);
      await queued?.onAccepted(tx, proof.id);
    });
  } catch (error) {
    if (!(error instanceof StaleStateError)) throw error;
    submitted = false;
  }
  if (!submitted) {
    return refuse("STALE", "La evidencia o el viaje cambiaron mientras enviaba (aprobación o cancelación). Avise a operaciones.");
  }

  await sendLocalNotification({
    tenantId: tenant.id,
    customerAccountId: trip.customerAccountId,
    channel: "PORTAL",
    recipient: "operations",
    subject: `Evidencia recibida ${trip.reference}`,
    body: `El conductor envió evidencia para ${trip.reference}.`,
  });
  return { ok: true, proofId: proof.id };
}
