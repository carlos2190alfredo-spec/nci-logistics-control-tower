import { createHash } from "node:crypto";
import { ZodError } from "zod";
import { getDb } from "@/lib/server/db";
import { ErrorCodes } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { audit } from "@/lib/server/audit";
import {
  canonicalizeAction,
  type SyncAction,
  type SyncActionResult,
} from "@/lib/offline/generic-protocol";
import { getSyncActionEntry, type SyncCtx } from "@/lib/server/sync-actions/registry";
import { recordToFormData } from "@/lib/offline/generic-protocol";

const RECEIPT_TTL_DAYS = 30;

function hashAction(action: SyncAction): string {
  return createHash("sha256").update(canonicalizeAction(action)).digest("hex");
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

/** La clave ya tiene recibo: la está ejecutando (o la ejecutó) otra petición. */
class ReceiptAlreadyClaimed extends Error {}

/** El handler dijo que no: deshace el recibo reclamado antes de registrar el rechazo. */
class HandlerRefused extends Error {
  constructor(readonly result: { errorCode: string; retryable: boolean }) {
    super(result.errorCode);
  }
}

function receiptData(ctx: SyncCtx, action: SyncAction, payloadHash: string) {
  return {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    idempotencyKey: action.idempotencyKey,
    actionId: action.actionId,
    payloadHash,
    clientQueuedAt: new Date(action.clientQueuedAt),
    expiresAt: new Date(Date.now() + RECEIPT_TTL_DAYS * 24 * 60 * 60 * 1000),
  };
}

function receiptKey(ctx: SyncCtx, action: SyncAction) {
  return {
    tenantId_userId_idempotencyKey: {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      idempotencyKey: action.idempotencyKey,
    },
  };
}

/** Respuesta para una clave que ya tiene recibo, o `null` si no lo tiene. */
async function replayReceipt(ctx: SyncCtx, action: SyncAction, payloadHash: string): Promise<SyncActionResult | null> {
  const existing = await getDb().syncActionReceipt.findUnique({ where: receiptKey(ctx, action) });
  if (!existing) return null;

  if (existing.payloadHash !== payloadHash) {
    await audit({
      tenantId: ctx.tenantId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "sync.action.payload_tampered",
      entity: "SyncActionReceipt",
      entityId: existing.id,
      before: { previousHash: existing.payloadHash },
      after: { attemptedHash: payloadHash, actionId: action.actionId },
    });
    return outcome(action, "REJECTED", { errorCode: ErrorCodes.PAYLOAD_TAMPERED });
  }

  return {
    idempotencyKey: action.idempotencyKey,
    status: existing.status === "ACCEPTED" ? "DUPLICATE" : (existing.status as SyncActionResult["status"]),
    serverEntityId: existing.resultEntityId ?? undefined,
    errorCode: existing.errorCode ?? undefined,
    serverTimestamp: existing.processedAt.toISOString(),
    retryable: false,
  };
}

function outcome(
  action: SyncAction,
  status: SyncActionResult["status"],
  extra: { errorCode?: string; serverEntityId?: string; retryable?: boolean } = {},
): SyncActionResult {
  return {
    idempotencyKey: action.idempotencyKey,
    status,
    serverTimestamp: new Date().toISOString(),
    ...extra,
    retryable: extra.retryable ?? false,
  };
}

/**
 * Traduce un fallo definitivo a su código. Reintentar un dato inválido o un código repetido daría lo mismo siempre
 * (ADR-066, COD-07): se rechaza para que la persona lo vea y lo descarte.
 */
function permanentErrorCode(error: unknown): string | null {
  if (error instanceof HandlerRefused) return error.result.retryable ? null : error.result.errorCode;
  if (error instanceof ZodError) return "INVALID_PAYLOAD";
  if (isPrismaUniqueViolation(error)) return "DUPLICATE_CODE";
  return null;
}

async function processAction(ctx: SyncCtx, action: SyncAction): Promise<SyncActionResult> {
  const payloadHash = hashAction(action);

  // Whitelist server-side. Si un cliente inyecta un actionId desconocido
  // (incluidos "__proto__"/"constructor"), se rechaza sin ejecutar nada.
  const entry = getSyncActionEntry(action.actionId);
  if (!entry) return outcome(action, "REJECTED", { errorCode: "UNKNOWN_ACTION" });

  if (!entry.allowedRoles.includes(ctx.role)) {
    return outcome(action, "UNAUTHORIZED", { errorCode: ErrorCodes.ACCESS_DENIED });
  }

  try {
    const replay = await replayReceipt(ctx, action, payloadHash);
    if (replay) return replay;

    // El recibo se reclama PRIMERO y en la misma transacción que el efecto (ADR-066, DB-12): otra petición con la
    // misma clave espera al UNIQUE y no ejecuta nada; si algo falla, no queda ni recibo ni efecto.
    const done = await getDb().$transaction(async (tx) => {
      try {
        await tx.syncActionReceipt.create({ data: { ...receiptData(ctx, action, payloadHash), status: "ACCEPTED" } });
      } catch (error) {
        if (isPrismaUniqueViolation(error)) throw new ReceiptAlreadyClaimed();
        throw error;
      }
      const result = await entry.handler(ctx, recordToFormData(action.formData), tx);
      if (!result.ok) throw new HandlerRefused(result);
      await tx.syncActionReceipt.update({ where: receiptKey(ctx, action), data: { resultEntityId: result.entityId } });
      await audit({
        tenantId: ctx.tenantId,
        actorId: ctx.userId,
        actorRole: ctx.role,
        entityId: result.entityId,
        ...result.audit,
      }, tx);
      return result;
    });

    await done.afterCommit?.();
    return outcome(action, "ACCEPTED", { serverEntityId: done.entityId });
  } catch (error) {
    if (error instanceof ReceiptAlreadyClaimed) {
      const replay = await replayReceipt(ctx, action, payloadHash);
      if (replay) return replay;
    }

    const errorCode = permanentErrorCode(error);
    if (errorCode) {
      try {
        await getDb().syncActionReceipt.create({ data: { ...receiptData(ctx, action, payloadHash), status: "REJECTED", errorCode } });
      } catch (receiptError) {
        if (!isPrismaUniqueViolation(receiptError)) throw receiptError;
      }
      return outcome(action, "REJECTED", { errorCode });
    }

    logger.error("generic sync action failed", {
      idempotencyKey: action.idempotencyKey,
      actionId: action.actionId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return outcome(action, "RETRYABLE", { errorCode: ErrorCodes.SYNC_RETRYABLE, retryable: true });
  }
}

/**
 * Procesa un lote de acciones offline genéricas.
 * - Idempotencia: SyncActionReceipt.tenantId_userId_idempotencyKey UNIQUE.
 * - Payload tamper detection vía hash SHA-256 del canonicalizado.
 * - Whitelist por actionId (SYNC_ACTION_REGISTRY).
 * - Role check por handler.
 * - Una acción fallida NO aborta el lote.
 */
export async function processSyncActionBatch(
  ctx: SyncCtx,
  actions: SyncAction[],
): Promise<SyncActionResult[]> {
  const results: SyncActionResult[] = [];
  // Orden por localSequence para que un cliente que encoló varias acciones
  // dependientes las vea aplicadas en orden.
  for (const action of [...actions].sort((a, b) => a.localSequence - b.localSequence)) {
    results.push(await processAction(ctx, action));
  }
  return results;
}

/** Limpia recibos vencidos. Se puede llamar desde un cron. */
export async function pruneExpiredSyncReceipts() {
  await getDb().syncActionReceipt.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}
