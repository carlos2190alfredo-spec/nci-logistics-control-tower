/**
 * Códigos de error seguros expuestos al cliente. Los detalles técnicos quedan
 * en logs; hacia afuera solo viajan estos códigos + mensaje corto en español.
 */

export const ErrorCodes = {
  AUTH_REQUIRED: "AUTH_REQUIRED",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  ACCESS_DENIED: "ACCESS_DENIED",
  RESOURCE_NOT_FOUND: "RESOURCE_NOT_FOUND",
  STATE_CONFLICT: "STATE_CONFLICT",
  ASSIGNMENT_CHANGED: "ASSIGNMENT_CHANGED",
  INVALID_PAYLOAD: "INVALID_PAYLOAD",
  RATE_LIMITED: "RATE_LIMITED",
  UPLOAD_REJECTED: "UPLOAD_REJECTED",
  SYNC_RETRYABLE: "SYNC_RETRYABLE",
  SYNC_REJECTED: "SYNC_REJECTED",
  ORIGIN_MISMATCH: "ORIGIN_MISMATCH",
  PAYLOAD_TAMPERED: "PAYLOAD_TAMPERED",
  PLAN_LIMIT: "PLAN_LIMIT",
  DEPARTURE_BLOCKED: "DEPARTURE_BLOCKED",
  SESSION_MISMATCH: "SESSION_MISMATCH",
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export const errorMessages: Record<ErrorCode, string> = {
  AUTH_REQUIRED: "Sesión requerida.",
  SESSION_EXPIRED: "Su sesión expiró. Vuelva a iniciar sesión.",
  ACCESS_DENIED: "No tiene acceso a este recurso.",
  RESOURCE_NOT_FOUND: "Recurso no disponible.",
  STATE_CONFLICT: "El estado actual del viaje no permite esta acción.",
  ASSIGNMENT_CHANGED: "La asignación del viaje cambió.",
  INVALID_PAYLOAD: "Datos inválidos.",
  RATE_LIMITED: "Demasiadas solicitudes. Reintente en unos segundos.",
  UPLOAD_REJECTED: "Archivo rechazado.",
  SYNC_RETRYABLE: "Error temporal, se reintentara.",
  SYNC_REJECTED: "Acción rechazada.",
  ORIGIN_MISMATCH: "Origen no permitido.",
  PAYLOAD_TAMPERED: "El contenido de la solicitud fue alterado.",
  PLAN_LIMIT: "Su plan no admite más. Solicite ampliarlo a NCI Automation.",
  DEPARTURE_BLOCKED: "El viaje no puede salir todavía: avise a operaciones.",
  SESSION_MISMATCH: "La entrega la guardó otra persona: entre con su cuenta para enviarla.",
};
