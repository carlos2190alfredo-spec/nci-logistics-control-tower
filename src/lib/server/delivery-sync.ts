/**
 * Entregas guardadas en el teléfono que llegan al servidor (ADR-093). La clave del envío (`idempotencyKey`) tiene un
 * recibo en `offline_command_receipts`: aceptada una vez, ningún reintento la repite. Mientras se procesa queda como
 * «en curso» y otra petición del mismo viaje (otra pestaña, otro intento) espera. Sin "use server".
 */
import { createHash } from "node:crypto";
import type { TripStatus } from "@/generated/prisma";
import { canonicalizePayload } from "@/lib/offline/protocol";
import { audit } from "@/lib/server/audit";
import { getDb } from "@/lib/server/db";
import { hazmatDepartureProblem } from "@/lib/server/hazmat-departure";
import { submitDelivery, type DeliveryContext, type DeliveryInput, type DeliveryOutcome } from "@/lib/server/proof-submission";

export const DELIVERY_ACTION = "trip.delivery";
const RECEIPT_TTL_DAYS = 30;
/** Un envío que lleva más de esto sin terminar se da por cortado y el siguiente intento lo retoma. */
export const DELIVERY_CLAIM_STALE_MS = 5 * 60_000;
const IN_PROGRESS = "DELIVERY_IN_PROGRESS";
const RETRY = "DELIVERY_RETRY";
/** Antes de salir cargado: solo aquí tiene sentido explicar que la carga peligrosa frenó el viaje. */
const BEFORE_DEPARTURE: readonly TripStatus[] = [
  "SCHEDULED",
  "ASSIGNED",
  "DRIVER_CONFIRMED",
  "EN_ROUTE_TO_ORIGIN",
  "ARRIVED_AT_ORIGIN",
  "WAITING_AT_ORIGIN",
  "LOADING_OR_PICKUP",
];

export type QueuedDeliveryRequest = DeliveryInput & {
  idempotencyKey: string;
  /** Hora del teléfono al capturar y al enviar: su diferencia dice hace cuánto se firmó. */
  capturedAt: number;
  deviceNow: number;
};

export type QueuedDeliveryResult =
  | { status: "ACCEPTED" | "DUPLICATE" }
  | { status: "REJECTED"; code: string; message: string }
  | { status: "BUSY"; message: string };

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

type Claim = { kind: "claimed"; receiptId: string } | { kind: "duplicate" } | { kind: "busy" } | { kind: "tampered"; receiptId: string; previousHash: string };

async function claimDelivery(ctx: DeliveryContext, request: QueuedDeliveryRequest, payloadHash: string): Promise<Claim> {
  const driver = await getDb().driver.findFirst({ where: { tenantId: ctx.tenant.id, userId: ctx.userId }, select: { id: true } });
  return getDb().$transaction(async (tx) => {
    // Un solo envío a la vez por viaje: la comprobación y la reserva van juntas.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`delivery:${ctx.tenant.id}:${request.tripId}`}, 0))`;
    const existing = await tx.offlineCommandReceipt.findUnique({
      where: { tenantId_userId_idempotencyKey: { tenantId: ctx.tenant.id, userId: ctx.userId, idempotencyKey: request.idempotencyKey } },
    });
    if (existing) {
      if (existing.actionType !== DELIVERY_ACTION || existing.payloadHash !== payloadHash) {
        return { kind: "tampered", receiptId: existing.id, previousHash: existing.payloadHash };
      }
      if (existing.status === "ACCEPTED") return { kind: "duplicate" };
    }
    const running = await tx.offlineCommandReceipt.findFirst({
      where: {
        tenantId: ctx.tenant.id,
        tripId: request.tripId,
        actionType: DELIVERY_ACTION,
        status: "FAILED",
        errorCode: IN_PROGRESS,
        processedAt: { gt: new Date(Date.now() - DELIVERY_CLAIM_STALE_MS) },
      },
      select: { id: true },
    });
    if (running) return { kind: "busy" };

    // Un rechazo anterior se vuelve a evaluar: si el teléfono repite la clave es porque no llegó a saberlo o lo pidió.
    const claim = { status: "FAILED", errorCode: IN_PROGRESS, processedAt: new Date() } as const;
    const receipt = existing
      ? await tx.offlineCommandReceipt.update({ where: { id: existing.id }, data: claim, select: { id: true } })
      : await tx.offlineCommandReceipt.create({
          data: {
            ...claim,
            tenantId: ctx.tenant.id,
            userId: ctx.userId,
            driverId: driver?.id ?? null,
            tripId: request.tripId,
            idempotencyKey: request.idempotencyKey,
            actionType: DELIVERY_ACTION,
            payloadHash,
            clientQueuedAt: Number.isFinite(request.capturedAt) && request.capturedAt > 0 ? new Date(request.capturedAt) : null,
            expiresAt: new Date(Date.now() + RECEIPT_TTL_DAYS * 24 * 60 * 60 * 1000),
          },
          select: { id: true },
        });
    return { kind: "claimed", receiptId: receipt.id };
  });
}

/** Libera la reserva. Nunca pisa un envío que ya quedó aceptado. */
async function release(receiptId: string, status: "FAILED" | "REJECTED", errorCode: string) {
  await getDb().offlineCommandReceipt.updateMany({
    where: { id: receiptId, status: { not: "ACCEPTED" } },
    data: { status, errorCode, processedAt: new Date() },
  });
}

/** El conductor lo lee en carretera: si el viaje no llegó a salir por la carga peligrosa, se le dice. */
async function explain(ctx: DeliveryContext, tripId: string, outcome: Extract<DeliveryOutcome, { ok: false }>) {
  if (outcome.code !== "TRIP_STATUS") return outcome.message;
  const trip = await getDb().trip.findFirst({ where: { id: tripId, tenantId: ctx.tenant.id }, select: { status: true } });
  if (!trip || !BEFORE_DEPARTURE.includes(trip.status)) return outcome.message;
  const problem = await hazmatDepartureProblem(ctx.tenant.id, tripId);
  return problem ? `${outcome.message} La salida está frenada por la carga peligrosa. ${problem}` : outcome.message;
}

export async function processQueuedDelivery(ctx: DeliveryContext, request: QueuedDeliveryRequest, receivedAt = new Date()): Promise<QueuedDeliveryResult> {
  const { tripId, receiverName, observation, signatureData, evidenceFile } = request;
  // Las fotos capturadas no entran en la huella: entre un intento y otro pueden terminar de subir más.
  const file = evidenceFile ? sha256(Buffer.from(await evidenceFile.arrayBuffer())) : null;
  const payloadHash = sha256(canonicalizePayload({ tripId, receiverName, observation, signatureData, file }));

  const claim = await claimDelivery(ctx, request, payloadHash);
  if (claim.kind === "duplicate") return { status: "DUPLICATE" };
  if (claim.kind === "busy") return { status: "BUSY", message: "Ya se está enviando. Se comprobará de nuevo en un momento." };
  if (claim.kind === "tampered") {
    await audit({
      tenantId: ctx.tenant.id,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "offline.payload_tampered",
      entity: "OfflineCommandReceipt",
      entityId: claim.receiptId,
      before: { previousHash: claim.previousHash },
      after: { attemptedHash: payloadHash, actionType: DELIVERY_ACTION },
    });
    return { status: "REJECTED", code: "PAYLOAD_TAMPERED", message: "Lo guardado cambió respecto al primer envío. Descártelo y registre la entrega de nuevo." };
  }

  const elapsed = request.deviceNow - request.capturedAt;
  const late = Number.isFinite(elapsed) && elapsed > 60_000 && elapsed <= 7 * 24 * 60 * 60 * 1000;
  try {
    const outcome = await submitDelivery(ctx, request, {
      key: request.idempotencyKey,
      deliveredAt: late ? new Date(receivedAt.getTime() - elapsed) : null,
      onAccepted: async (tx, proofId) => {
        await tx.offlineCommandReceipt.update({
          where: { id: claim.receiptId },
          data: { status: "ACCEPTED", errorCode: null, resultEntityId: proofId, processedAt: new Date() },
        });
      },
    });
    if (outcome.ok) return { status: "ACCEPTED" };
    if (outcome.code === "STALE") {
      await release(claim.receiptId, "FAILED", RETRY);
      return { status: "BUSY", message: "El viaje cambió mientras se enviaba. Se intentará de nuevo." };
    }
    await release(claim.receiptId, "REJECTED", outcome.code);
    return { status: "REJECTED", code: outcome.code, message: await explain(ctx, tripId, outcome) };
  } catch (error) {
    await release(claim.receiptId, "FAILED", RETRY).catch(() => undefined);
    throw error;
  }
}
