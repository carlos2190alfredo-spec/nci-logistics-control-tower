import type { ComplianceDocStatus } from "@/generated/prisma";
import type { ComplianceLight } from "@/lib/ui/compliance";
import { canBlockDispatch, computeExpiry, documentBlocksNow, reconcileStatus } from "@/lib/compliance/expiry";

/** Forma mínima de documento requerida para evaluar el semáforo. */
export type EvaluableDocument = {
  status: ComplianceDocStatus;
  expiresAt: Date | null;
  alertDaysBefore: number[];
  blocksDispatch: boolean;
  /** Si viene, solo bloquean los tipos que el despacho comprueba. */
  entityType?: string;
};

export type EvaluatedDocument<T extends EvaluableDocument = EvaluableDocument> = T & {
  effectiveStatus: ComplianceDocStatus;
  daysUntilExpiry: number | null;
  blocksNow: boolean;
};

export type ComplianceSummary<T extends EvaluableDocument = EvaluableDocument> = {
  light: ComplianceLight;
  documents: EvaluatedDocument<T>[];
  counts: Record<ComplianceDocStatus, number>;
  blockingCount: number;
};

/** Cuántos documentos hay de cada estado efectivo, separando los que bloquean despacho. */
export type ComplianceTally = { effectiveStatus: ComplianceDocStatus; blocksDispatch: boolean; count: number };

export type ComplianceTotals = Omit<ComplianceSummary, "documents">;

function emptyCounts(): Record<ComplianceDocStatus, number> {
  return {
    PENDIENTE: 0,
    EN_REVISION: 0,
    VIGENTE: 0,
    PROXIMO_A_VENCER: 0,
    VENCIDO: 0,
    RECHAZADO: 0,
    SUSPENDIDO: 0,
    REEMPLAZADO: 0,
    NO_APLICABLE: 0,
  };
}

/**
 * Semáforo global determinista a partir de las cuentas por estado efectivo.
 *
 * Política (determinista, sin IA):
 * - ROJO: algún documento que bloquea despacho está VENCIDO/SUSPENDIDO/RECHAZADO.
 * - GRIS: sin rojos, pero algún documento que bloquea despacho está PENDIENTE o
 *   EN_REVISION (información incompleta / no verificada).
 * - AMARILLO: sin rojos ni grises, pero hay algún PROXIMO_A_VENCER o VENCIDO
 *   (no bloqueante) → advertencias.
 * - VERDE: todo en regla.
 */
export function summarizeTallies(tallies: ComplianceTally[]): ComplianceTotals {
  const counts = emptyCounts();
  let blockingCount = 0;
  let anyIncompleteBlocker = false;

  for (const { effectiveStatus, blocksDispatch, count } of tallies) {
    counts[effectiveStatus] += count;
    if (documentBlocksNow({ blocksDispatch, status: effectiveStatus })) blockingCount += count;
    if (blocksDispatch && count > 0 && (effectiveStatus === "PENDIENTE" || effectiveStatus === "EN_REVISION")) {
      anyIncompleteBlocker = true;
    }
  }

  let light: ComplianceLight;
  if (blockingCount > 0) light = "ROJO";
  else if (anyIncompleteBlocker) light = "GRIS";
  else if (counts.PROXIMO_A_VENCER > 0 || counts.VENCIDO > 0) light = "AMARILLO";
  else light = "VERDE";

  return { light, counts, blockingCount };
}

/** Evalúa cada documento y devuelve además el semáforo global del conjunto. */
export function summarizeCompliance<T extends EvaluableDocument>(
  docs: T[],
  now: Date,
): ComplianceSummary<T> {
  const documents: EvaluatedDocument<T>[] = docs.map((doc) => {
    const expiry = computeExpiry({
      expiresAt: doc.expiresAt,
      alertDaysBefore: doc.alertDaysBefore,
      now,
    });
    const effectiveStatus = reconcileStatus(doc.status, expiry.derived);
    const blocksNow = documentBlocksNow({ blocksDispatch: doc.blocksDispatch, status: effectiveStatus, entityType: doc.entityType });

    return { ...doc, effectiveStatus, daysUntilExpiry: expiry.daysUntilExpiry, blocksNow };
  });

  const totals = summarizeTallies(
    documents.map((doc) => ({
      effectiveStatus: doc.effectiveStatus,
      blocksDispatch: doc.blocksDispatch && (doc.entityType === undefined || canBlockDispatch(doc.entityType)),
      count: 1,
    })),
  );
  return { ...totals, documents };
}
