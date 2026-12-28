/**
 * La sugerencia de conductor de un viaje y lo que se hace con ella (ADR-086). PURA.
 * Se acepta asignando al sugerido; asignar a otro pide el motivo; también se puede descartar.
 */
export const DISQUALIFIED_PREFIX = "Descartado: ";

type Suggestion = { id: string; rank: number; status: string; driverId: string | null; recommendationTitle: string; createdAt: Date };

/** La vigente: la primera de la última generación (es lo que muestra la tarjeta del viaje). */
export function latestSuggestion<T extends Suggestion>(rows: readonly T[]): T | null {
  return rows.filter((row) => row.rank === 1).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
}

/** La vigente si todavía está sin resolver y propone a alguien que sí podía asignarse. */
export function pendingSuggestion<T extends Suggestion>(rows: readonly T[]): (T & { driverId: string }) | null {
  const row = latestSuggestion(rows);
  if (!row || row.status !== "GENERATED" || !row.driverId || row.recommendationTitle.startsWith(DISQUALIFIED_PREFIX)) return null;
  return row as T & { driverId: string };
}
