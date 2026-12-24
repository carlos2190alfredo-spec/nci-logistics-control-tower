/**
 * Seguimiento de una incidencia (ADR-065). PURO: sin base de datos.
 * Abierta → En atención → Resuelta (o directo a Resuelta), siempre con una nota interna.
 */
import type { IncidentStatus, TenantRole } from "@/generated/prisma";

export const INCIDENT_FOLLOWUP_ROLES = ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER"] as const satisfies readonly TenantRole[];

/**
 * Quién registra incidencias (AUTZ-01). El conductor, además, solo sobre un viaje suyo sin cerrar.
 * Seguridad registra pero no hace el seguimiento (decisión del dueño, 2026-12-23).
 */
export const INCIDENT_REPORT_ROLES = [...INCIDENT_FOLLOWUP_ROLES, "SAFETY_MANAGER", "DRIVER"] as const satisfies readonly TenantRole[];

export function canReportIncidents(role: TenantRole) {
  return (INCIDENT_REPORT_ROLES as readonly TenantRole[]).includes(role);
}

export type IncidentFollowUp = "IN_PROGRESS" | "RESOLVED";

export const incidentFollowUpLabel: Record<IncidentFollowUp, string> = {
  IN_PROGRESS: "En atención",
  RESOLVED: "Resuelta",
};

/** Estados que se pueden marcar desde `current`. Vacío: la incidencia ya está terminada. */
export function incidentFollowUps(current: IncidentStatus): IncidentFollowUp[] {
  if (current === "RESOLVED" || current === "CLOSED") return [];
  return current === "IN_PROGRESS" ? ["RESOLVED"] : ["IN_PROGRESS", "RESOLVED"];
}

export function canFollowUpIncidents(role: TenantRole) {
  return (INCIDENT_FOLLOWUP_ROLES as readonly TenantRole[]).includes(role);
}

/*
 * Mensaje para el cliente (ADR-077). El del conductor espera a que operaciones lo publique, corrija o descarte.
 * Pendiente = hay mensaje y no está visible; descartado = sin mensaje (el texto queda en la auditoría).
 */

/** true si el mensaje sale al cliente al registrarse, sin revisión. */
export function publishesCustomerMessage(author: TenantRole, message: string | null | undefined): boolean {
  return Boolean(message) && author !== "DRIVER";
}

export function isCustomerMessagePending(incident: { customerMessage: string | null; visibleToCustomer: boolean }): boolean {
  return Boolean(incident.customerMessage) && !incident.visibleToCustomer;
}

/** La misma condición para consultar; úsela siempre junto al `tenantId`. */
export const PENDING_CUSTOMER_MESSAGE_WHERE = { visibleToCustomer: false, customerMessage: { not: null } } as const;

/** Lo revisa quien hace el seguimiento. */
export function canReviewCustomerMessage(role: TenantRole) {
  return canFollowUpIncidents(role);
}
