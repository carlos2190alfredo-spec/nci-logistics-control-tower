import type { TenantRole, TripStatus } from "@/generated/prisma";
import { canTransition } from "@/lib/domain/state-machine";
import type { LocalCommandRecord } from "@/lib/offline/db";

/**
 * Lógica pura de la cola del conductor (ADR-066, UI-03): qué estado tendrá el viaje cuando se envíe lo encolado y
 * qué comandos pueden enviarse ya sin adelantar un paso a otro anterior del mismo viaje.
 */

type QueuedPayload = { actionType: string; tripId: string; nextStatus?: TripStatus };

/** Estados de la cola que todavía no han llegado al servidor. */
const UNSENT: readonly LocalCommandRecord["status"][] = ["PENDING", "SYNCING", "RETRYABLE_ERROR"];

export function queuedPayload(record: LocalCommandRecord): QueuedPayload {
  return (record.command as { payload: QueuedPayload }).payload;
}

const bySequence = (a: LocalCommandRecord, b: LocalCommandRecord) => a.localSequence - b.localSequence;

export function isUnsentTransition(record: LocalCommandRecord, tripId: string, nextStatus?: TripStatus) {
  if (!UNSENT.includes(record.status)) return false;
  const payload = queuedPayload(record);
  if (payload.actionType !== "trip.transition" || payload.tripId !== tripId) return false;
  return nextStatus === undefined || payload.nextStatus === nextStatus;
}

/**
 * Un paso ya confirmado que la pantalla todavía no muestra: el servidor respondió después de generar sus datos.
 * Sin esto, entre la confirmación y la relectura el botón volvía a ofrecer el paso recién hecho (COD-01).
 */
function isConfirmedAfter(record: LocalCommandRecord, tripId: string, renderedAt: string) {
  if (record.status !== "SYNCED" || !record.serverTimestamp || record.serverTimestamp <= renderedAt) return false;
  const payload = queuedPayload(record);
  return payload.actionType === "trip.transition" && payload.tripId === tripId;
}

/**
 * Estado del viaje contando los pasos guardados en el teléfono que la pantalla aún no refleja: los sin enviar y los
 * confirmados después de `renderedAt` (cuándo leyó el servidor los datos que se están mostrando).
 */
export function projectTripStatus(
  serverStatus: TripStatus,
  tripId: string,
  records: readonly LocalCommandRecord[],
  role: TenantRole,
  renderedAt: string,
): TripStatus {
  let status = serverStatus;
  for (const record of [...records].sort(bySequence)) {
    if (!isUnsentTransition(record, tripId) && !isConfirmedAfter(record, tripId, renderedAt)) continue;
    const next = queuedPayload(record).nextStatus;
    if (next && canTransition(status, next, role)) status = next;
  }
  return status;
}

/**
 * Un paso en conflicto porque antes, en el mismo viaje, se frenó la salida por la carga peligrosa: el aviso genérico de
 * «el estado cambió» confundiría al conductor.
 */
export function followsBlockedDeparture(record: LocalCommandRecord, records: readonly LocalCommandRecord[]): boolean {
  if (record.status !== "CONFLICT") return false;
  const payload = queuedPayload(record);
  if (payload.actionType !== "trip.transition") return false;
  return records.some(
    (other) =>
      other.lastErrorCode === "DEPARTURE_BLOCKED" &&
      other.localSequence < record.localSequence &&
      queuedPayload(other).tripId === payload.tripId,
  );
}

function isDue(record: LocalCommandRecord, now: number) {
  if (record.status === "PENDING" || record.status === "SYNCING") return true;
  // La espera creciente es para fallos del servidor o de la red. Con la sesión vencida no aplica: en cuanto la
  // persona vuelve a entrar, lo guardado sale sin esperar.
  if (record.lastErrorCode === "SESSION_EXPIRED") return true;
  return record.status === "RETRYABLE_ERROR" && (!record.nextRetryAt || record.nextRetryAt <= now);
}

/**
 * Comandos que se pueden enviar en esta pasada, en orden. Si un paso de un viaje está esperando su reintento, los
 * posteriores del mismo viaje esperan con él: enviarlos antes daría un conflicto y se perderían.
 */
export function selectEligible(records: readonly LocalCommandRecord[], now = Date.now()): LocalCommandRecord[] {
  const waiting = new Set<string>();
  const eligible: LocalCommandRecord[] = [];
  for (const record of [...records].sort(bySequence)) {
    if (!UNSENT.includes(record.status)) continue;
    const payload = queuedPayload(record);
    const isTransition = payload.actionType === "trip.transition";
    if (isTransition && waiting.has(payload.tripId)) continue;
    if (isDue(record, now)) eligible.push(record);
    else if (isTransition) waiting.add(payload.tripId);
  }
  return eligible;
}
