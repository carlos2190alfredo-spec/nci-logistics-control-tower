/**
 * Seguimiento de una incidencia (ADR-065). PURO: sin base de datos.
 * Abierta → En atención → Resuelta (o directo a Resuelta), siempre con una nota interna.
 */
import type { IncidentStatus, TenantRole } from "@/generated/prisma";
import { hasPermission } from "@/lib/domain/tenant-permissions";

/**
 * Quién registra incidencias (AUTZ-01). El conductor, además, solo sobre un viaje suyo sin cerrar.
 * Seguridad registra pero no hace el seguimiento (decisión del dueño, 2026-12-23).
 */
export function canReportIncidents(role: TenantRole) {
  return hasPermission(role, "tenant.incidents.report");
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
  return hasPermission(role, "tenant.incidents.followUp");
}

/*
 * Mensaje para el cliente (ADR-077). El del conductor (y el de cumplimiento) espera a que operaciones o atención al
 * cliente lo publique, corrija o descarte.
 * Pendiente = hay mensaje y no está visible; descartado = sin mensaje (el texto queda en la auditoría).
 */

/** true si el mensaje sale al cliente al registrarse, sin revisión. */
export function publishesCustomerMessage(author: TenantRole, message: string | null | undefined): boolean {
  return Boolean(message) && hasPermission(author, "tenant.incidents.publishMessage");
}

export function isCustomerMessagePending(incident: { customerMessage: string | null; visibleToCustomer: boolean }): boolean {
  return Boolean(incident.customerMessage) && !incident.visibleToCustomer;
}

/** La misma condición para consultar; úsela siempre junto al `tenantId`. */
export const PENDING_CUSTOMER_MESSAGE_WHERE = { visibleToCustomer: false, customerMessage: { not: null } } as const;

/** Lo revisa quien hace el seguimiento y atención al cliente. */
export function canReviewCustomerMessage(role: TenantRole) {
  return hasPermission(role, "tenant.incidents.reviewMessage");
}
