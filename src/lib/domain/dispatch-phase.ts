import type { TripStatus } from "@/generated/prisma";
import { customerVisibleStatus } from "@/lib/domain/state-machine";

/**
 * Estados del viaje en tres capas (Fase 2, ADR-039). PURO: no toca la máquina de estados
 * ni la base de datos; solo agrupa los 21 estados técnicos para quien despacha.
 *
 * 1. Cliente (`customerVisibleStatus`): lo que ve la empresa cliente en el portal.
 * 2. Despacho (`dispatchPhaseOf`): 6 fases para el tablero de operaciones.
 * 3. Técnico (`TripStatus`): el estado exacto, solo en la ficha del viaje.
 */
export const DISPATCH_PHASES = [
  { key: "por_asignar", label: "Por asignar", hint: "Falta unidad y conductor", tone: "warning" },
  { key: "asignado", label: "Asignado", hint: "Esperando salida", tone: "info" },
  { key: "en_ruta", label: "En ruta", hint: "Hacia el origen, en carga o en tránsito", tone: "info" },
  { key: "en_entrega", label: "En entrega", hint: "En el destino", tone: "info" },
  { key: "por_cerrar", label: "Por cerrar", hint: "Prueba de entrega y cierre", tone: "success" },
  { key: "requiere_atencion", label: "Requiere atención", hint: "Entrega fallida o dato pendiente", tone: "danger" },
] as const;

export type DispatchPhaseKey = (typeof DISPATCH_PHASES)[number]["key"];

const PHASE_BY_STATUS: Record<TripStatus, DispatchPhaseKey | null> = {
  REQUESTED: "por_asignar",
  UNDER_REVIEW: "por_asignar",
  CONFIRMED: "por_asignar",
  SCHEDULED: "por_asignar",
  ASSIGNED: "asignado",
  DRIVER_CONFIRMED: "asignado",
  EN_ROUTE_TO_ORIGIN: "en_ruta",
  ARRIVED_AT_ORIGIN: "en_ruta",
  WAITING_AT_ORIGIN: "en_ruta",
  LOADING_OR_PICKUP: "en_ruta",
  IN_TRANSIT: "en_ruta",
  ARRIVED_AT_DESTINATION: "en_entrega",
  DELIVERY_IN_PROGRESS: "en_entrega",
  DELIVERED: "por_cerrar",
  EVIDENCE_PENDING: "por_cerrar",
  EVIDENCE_SUBMITTED: "por_cerrar",
  EVIDENCE_APPROVED: "por_cerrar",
  INFORMATION_REQUIRED: "requiere_atencion",
  DELIVERY_FAILED: "requiere_atencion",
  // Terminales: ya no están en el tablero de viajes activos.
  CLOSED: null,
  CANCELLED: null,
};

export function dispatchPhaseOf(status: TripStatus): DispatchPhaseKey | null {
  return PHASE_BY_STATUS[status];
}

export function isDispatchPhaseKey(value: unknown): value is DispatchPhaseKey {
  return typeof value === "string" && DISPATCH_PHASES.some((phase) => phase.key === value);
}

/** Cuenta viajes por fase (todas las fases aparecen, aunque sea con 0). */
export function countByDispatchPhase(trips: ReadonlyArray<{ status: TripStatus }>): Record<DispatchPhaseKey, number> {
  const counts = Object.fromEntries(DISPATCH_PHASES.map((phase) => [phase.key, 0])) as Record<DispatchPhaseKey, number>;
  for (const trip of trips) {
    const phase = dispatchPhaseOf(trip.status);
    if (phase) counts[phase] += 1;
  }
  return counts;
}

/** Agrupa los viajes activos por fase (todas las fases presentes, en orden; terminales fuera). */
export function groupByDispatchPhase<T extends { status: TripStatus }>(trips: readonly T[]): Record<DispatchPhaseKey, T[]> {
  const groups = Object.fromEntries(DISPATCH_PHASES.map((phase) => [phase.key, [] as T[]])) as Record<DispatchPhaseKey, T[]>;
  for (const trip of trips) {
    const phase = dispatchPhaseOf(trip.status);
    if (phase) groups[phase].push(trip);
  }
  return groups;
}

/** Vista de `/trips`: lista de tarjetas (por defecto) o tablero por columnas. Valor del query validado. */
export type TripsView = "lista" | "tablero";
export function parseTripsView(value: unknown): TripsView {
  return value === "tablero" ? "tablero" : "lista";
}

export function filterByDispatchPhase<T extends { status: TripStatus }>(trips: readonly T[], phase: DispatchPhaseKey | null): T[] {
  return phase ? trips.filter((trip) => dispatchPhaseOf(trip.status) === phase) : [...trips];
}

/** Las tres capas de un estado, para mostrar la misma verdad a cada perfil. */
export function tripStateLayers(status: TripStatus) {
  const phase = dispatchPhaseOf(status);
  return {
    customer: customerVisibleStatus[status],
    phase: phase ? DISPATCH_PHASES.find((p) => p.key === phase)!.label : status === "CLOSED" ? "Cerrado" : "Cancelado",
    technical: status,
  };
}
