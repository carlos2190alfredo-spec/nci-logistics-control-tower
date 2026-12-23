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
