import type { ProofStatus, TenantRole, TripStatus } from "@/generated/prisma";

export const customerVisibleStatus: Record<TripStatus, string> = {
  REQUESTED: "Solicitud recibida",
  UNDER_REVIEW: "Solicitud recibida",
  INFORMATION_REQUIRED: "Información pendiente",
  CONFIRMED: "Servicio confirmado",
  SCHEDULED: "Servicio confirmado",
  ASSIGNED: "Unidad asignada",
  DRIVER_CONFIRMED: "Unidad asignada",
  EN_ROUTE_TO_ORIGIN: "En camino al origen",
  ARRIVED_AT_ORIGIN: "Operación en origen",
  WAITING_AT_ORIGIN: "Operación en origen",
  LOADING_OR_PICKUP: "Operación en origen",
  IN_TRANSIT: "En tránsito",
  ARRIVED_AT_DESTINATION: "Llegada al destino",
  DELIVERY_IN_PROGRESS: "Llegada al destino",
  DELIVERY_FAILED: "Entrega no completada",
  DELIVERED: "Entrega realizada",
  EVIDENCE_PENDING: "Entrega realizada",
  EVIDENCE_SUBMITTED: "Documentación disponible",
  EVIDENCE_APPROVED: "Documentación disponible",
  CLOSED: "Servicio cerrado",
  CANCELLED: "Servicio cancelado",
};

type Transition = {
  from: TripStatus;
  to: TripStatus;
  roles: TenantRole[];
  /**
   * Transicion de excepcion: exige motivo escrito y no aparece en el flujo
   * normal de "Avanzar" ni en la cola offline del conductor.
   */
  requiresReason?: boolean;
  /**
   * Transicion que NO es un cambio de estado generico: solo la ejecuta el flujo
   * dedicado indicado, porque exige datos verificados (firma, archivo escaneado,
   * POD generado). Queda fuera de `canTransition` y `nextStatuses`: ni el
   * "Avanzar" de operaciones ni la cola offline del conductor pueden alcanzarla.
   */
  dedicatedFlow?: DedicatedTripFlow;
};

/** Flujos con logica propia: asignar recursos y mover el viaje por los estados de evidencia. */
export type DedicatedTripFlow = "ASSIGN" | "SUBMIT_PROOF" | "APPROVE_PROOF";

/**
 * Próximo hito, en lenguaje natural, para mostrar al cliente en el portal.
 * Responde "¿qué sigue?" sin exponer estados técnicos.
 */
export const customerNextStep: Record<TripStatus, string> = {
  REQUESTED: "Operaciones revisará su solicitud",
  UNDER_REVIEW: "Operaciones revisará su solicitud",
  INFORMATION_REQUIRED: "Necesitamos un dato suyo para continuar",
  CONFIRMED: "Se asignará una unidad y un conductor",
  SCHEDULED: "Se asignará una unidad y un conductor",
  ASSIGNED: "El conductor confirmará e irá al origen",
  DRIVER_CONFIRMED: "El conductor se dirigirá al punto de origen",
  EN_ROUTE_TO_ORIGIN: "El conductor llegará al punto de origen",
  ARRIVED_AT_ORIGIN: "Se realizará la carga",
  WAITING_AT_ORIGIN: "Se realizará la carga",
  LOADING_OR_PICKUP: "La unidad saldrá hacia el destino",
  IN_TRANSIT: "La unidad llegará al destino",
  ARRIVED_AT_DESTINATION: "Se realizará la entrega",
  DELIVERY_IN_PROGRESS: "Se completará la entrega",
  DELIVERY_FAILED: "Operaciones coordinará un nuevo intento o el retorno de la carga",
  DELIVERED: "Se preparará la prueba de entrega",
  EVIDENCE_PENDING: "Se preparará la prueba de entrega",
  EVIDENCE_SUBMITTED: "La documentación quedará disponible para descarga",
  EVIDENCE_APPROVED: "La documentación está disponible para descarga",
  CLOSED: "Servicio finalizado",
  CANCELLED: "El servicio fue cancelado. Contacte a operaciones si necesita reprogramarlo",
};

const DRIVER_FLOW_ROLES: TenantRole[] = ["DRIVER", "DISPATCHER", "TENANT_OWNER"];

/** Roles que pueden ejecutar transiciones de excepcion (cancelar, entrega fallida, reintento). */
const EXCEPTION_ROLES: TenantRole[] = ["OPERATIONS_MANAGER", "DISPATCHER", "TENANT_OWNER", "TENANT_ADMIN"];

/**
 * Despues de cargar, cancelar implica devolver mercancia: solo mandos
 * (no el despachador) pueden hacerlo.
 */
const LATE_CANCEL_ROLES: TenantRole[] = ["OPERATIONS_MANAGER", "TENANT_OWNER", "TENANT_ADMIN"];

/** Estados en los que operaciones puede (re)asignar vehiculo, equipo y conductor. */
export const ASSIGNABLE_TRIP_STATUSES: readonly TripStatus[] = ["CONFIRMED", "SCHEDULED", "ASSIGNED", "DRIVER_CONFIRMED"];

/** Estados en los que el conductor puede registrar evidencia de entrega. */
export const EVIDENCE_SUBMITTABLE_STATUSES: readonly TripStatus[] = [
  "DELIVERY_IN_PROGRESS",
  "DELIVERED",
  "EVIDENCE_PENDING",
  "EVIDENCE_SUBMITTED",
];

/** Quién registra evidencia de entrega (AUTZ-02): el conductor y quienes operan el viaje desde la misma pantalla. */
export const EVIDENCE_SUBMITTER_ROLES: readonly TenantRole[] = ["DRIVER", "DISPATCHER", "OPERATIONS_MANAGER", "TENANT_OWNER"];

/** Estados en los que tiene sentido una hora estimada de llegada: confirmado y todavía sin llegar (ADR-058). */
export const ETA_EDITABLE_TRIP_STATUSES: readonly TripStatus[] = [
  "CONFIRMED",
  "SCHEDULED",
  "ASSIGNED",
  "DRIVER_CONFIRMED",
  "EN_ROUTE_TO_ORIGIN",
  "ARRIVED_AT_ORIGIN",
  "WAITING_AT_ORIGIN",
  "LOADING_OR_PICKUP",
  "IN_TRANSIT",
];

/** Estados terminales: ninguna accion operativa los modifica. */
export const TERMINAL_TRIP_STATUSES: readonly TripStatus[] = ["CLOSED", "CANCELLED"];

const EARLY_CANCELLABLE: TripStatus[] = [
  "CONFIRMED",
  "SCHEDULED",
  "ASSIGNED",
  "DRIVER_CONFIRMED",
  "EN_ROUTE_TO_ORIGIN",
  "ARRIVED_AT_ORIGIN",
  "WAITING_AT_ORIGIN",
];

const LATE_CANCELLABLE: TripStatus[] = [
  "LOADING_OR_PICKUP",
  "IN_TRANSIT",
  "ARRIVED_AT_DESTINATION",
  "DELIVERY_IN_PROGRESS",
  "DELIVERY_FAILED",
];

export const tripTransitions: Transition[] = [
  { from: "REQUESTED", to: "UNDER_REVIEW", roles: ["OPERATIONS_MANAGER", "DISPATCHER", "TENANT_OWNER"] },
  { from: "UNDER_REVIEW", to: "CONFIRMED", roles: ["OPERATIONS_MANAGER", "DISPATCHER", "TENANT_OWNER"] },
  { from: "CONFIRMED", to: "SCHEDULED", roles: ["DISPATCHER", "TENANT_OWNER"] },
  // AUTZ-03: «Unidad asignada» solo la alcanza `assignTripAction`, que exige conductor y vehículo y comprueba
  // cumplimiento, mantenimiento y choques de horario.
  { from: "SCHEDULED", to: "ASSIGNED", roles: ["DISPATCHER", "TENANT_OWNER"], dedicatedFlow: "ASSIGN" },
  { from: "ASSIGNED", to: "DRIVER_CONFIRMED", roles: DRIVER_FLOW_ROLES },
  { from: "DRIVER_CONFIRMED", to: "EN_ROUTE_TO_ORIGIN", roles: DRIVER_FLOW_ROLES },
  { from: "EN_ROUTE_TO_ORIGIN", to: "ARRIVED_AT_ORIGIN", roles: DRIVER_FLOW_ROLES },
  { from: "ARRIVED_AT_ORIGIN", to: "WAITING_AT_ORIGIN", roles: DRIVER_FLOW_ROLES },
  // La espera en origen es opcional: si no hubo espera se pasa directo a carga.
  { from: "ARRIVED_AT_ORIGIN", to: "LOADING_OR_PICKUP", roles: DRIVER_FLOW_ROLES },
  { from: "WAITING_AT_ORIGIN", to: "LOADING_OR_PICKUP", roles: DRIVER_FLOW_ROLES },
  { from: "LOADING_OR_PICKUP", to: "IN_TRANSIT", roles: DRIVER_FLOW_ROLES },
  { from: "IN_TRANSIT", to: "ARRIVED_AT_DESTINATION", roles: DRIVER_FLOW_ROLES },
  { from: "ARRIVED_AT_DESTINATION", to: "DELIVERY_IN_PROGRESS", roles: DRIVER_FLOW_ROLES },
  { from: "DELIVERY_IN_PROGRESS", to: "DELIVERED", roles: DRIVER_FLOW_ROLES },
  { from: "DELIVERED", to: "EVIDENCE_PENDING", roles: ["DRIVER", "OPERATIONS_MANAGER", "TENANT_OWNER"] },
  // Los estados de evidencia solo se alcanzan por sus flujos dedicados
  // (submitProofAction / approveProofAction): sin firma, archivo ni POD no hay
  // evidencia que registrar ni aprobar.
  {
    from: "EVIDENCE_PENDING",
    to: "EVIDENCE_SUBMITTED",
    roles: ["DRIVER", "OPERATIONS_MANAGER", "TENANT_OWNER"],
    dedicatedFlow: "SUBMIT_PROOF",
  },
  {
    from: "EVIDENCE_SUBMITTED",
    to: "EVIDENCE_APPROVED",
    roles: ["OPERATIONS_MANAGER", "TENANT_OWNER"],
    dedicatedFlow: "APPROVE_PROOF",
  },
  // El cierre es un cambio de estado generico, pero `canCloseTrip` exige ademas
  // la evidencia aprobada (y su POD) antes de ejecutarlo.
  { from: "EVIDENCE_APPROVED", to: "CLOSED", roles: ["OPERATIONS_MANAGER", "TENANT_OWNER"] },

  // --- Excepciones (exigen motivo) ---
  // Entrega fallida: receptor ausente, rechazo de carga, direccion incorrecta...
  { from: "ARRIVED_AT_DESTINATION", to: "DELIVERY_FAILED", roles: EXCEPTION_ROLES, requiresReason: true },
  { from: "DELIVERY_IN_PROGRESS", to: "DELIVERY_FAILED", roles: EXCEPTION_ROLES, requiresReason: true },
  // Reintento de entrega o retorno de la carga: la unidad vuelve a estar en transito.
  { from: "DELIVERY_FAILED", to: "IN_TRANSIT", roles: EXCEPTION_ROLES, requiresReason: true },
  // Cancelacion.
  ...EARLY_CANCELLABLE.map((from) => ({ from, to: "CANCELLED" as const, roles: EXCEPTION_ROLES, requiresReason: true })),
  ...LATE_CANCELLABLE.map((from) => ({ from, to: "CANCELLED" as const, roles: LATE_CANCEL_ROLES, requiresReason: true })),
];

function findTransition(from: TripStatus, to: TripStatus, role: TenantRole) {
  return tripTransitions.find(
    (transition) =>
      transition.from === from &&
      transition.to === to &&
      !transition.dedicatedFlow &&
      transition.roles.includes(role),
  );
}

/**
 * Cambio de estado generico permitido para el rol. Excluye las transiciones de
 * flujo dedicado (evidencia enviada / aprobada): esas solo las ejecutan
 * `submitProofAction` y `approveProofAction`.
 */
export function canTransition(from: TripStatus, to: TripStatus, role: TenantRole) {
  return findTransition(from, to, role) !== undefined;
}

/** Estados que solo se alcanzan por un flujo dedicado, nunca por un cambio generico. */
export const DEDICATED_FLOW_TARGET_STATUSES: readonly TripStatus[] = tripTransitions
  .filter((transition) => transition.dedicatedFlow)
  .map((transition) => transition.to);

/** true si `to` solo se alcanza por un flujo dedicado (asignación, evidencia enviada o aprobada). */
export function requiresDedicatedFlow(to: TripStatus) {
  return DEDICATED_FLOW_TARGET_STATUSES.includes(to);
}

/**
 * Un viaje solo se cierra con la evidencia aprobada y su POD generado
 * (`proofReady` lo fija unicamente `approveProofAction`).
 */
export function canCloseTrip(trip: { proofReady: boolean; proof: { status: ProofStatus } | null }) {
  return trip.proofReady && trip.proof?.status === "APPROVED";
}

/** true si la transicion existe y exige motivo escrito. */
export function transitionRequiresReason(from: TripStatus, to: TripStatus, role: TenantRole) {
  return findTransition(from, to, role)?.requiresReason === true;
}

/**
 * Siguientes estados del flujo normal (sin excepciones ni flujos dedicados).
 * Es la lista que ofrecen el "Avanzar" de operaciones y la app del conductor.
 */
export function nextStatuses(from: TripStatus, role: TenantRole) {
  return tripTransitions
    .filter(
      (transition) =>
        transition.from === from &&
        transition.roles.includes(role) &&
        !transition.requiresReason &&
        !transition.dedicatedFlow,
    )
    .map((transition) => transition.to);
}

/** Transiciones de excepcion disponibles (cancelar, entrega fallida, reintento). */
export function exceptionStatuses(from: TripStatus, role: TenantRole) {
  return tripTransitions
    .filter((transition) => transition.from === from && transition.roles.includes(role) && transition.requiresReason)
    .map((transition) => transition.to);
}

export const MIN_REASON_LENGTH = 5;
