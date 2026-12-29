/**
 * Seguimiento de una incidencia (ADR-065). PURO: sin base de datos.
 * Abierta → En atención → Resuelta (o directo a Resuelta), siempre con una nota interna.
 */
import type { IncidentPriority, IncidentStatus, TenantRole } from "@/generated/prisma";
import { hasPermission } from "@/lib/domain/tenant-permissions";

/**
 * Quién registra incidencias (AUTZ-01). El conductor, además, solo sobre un viaje suyo sin cerrar.
 * Seguridad registra pero no hace el seguimiento (decisión del dueño, 2026-12-23).
 */
export function canReportIncidents(role: TenantRole) {
  return hasPermission(role, "tenant.incidents.report");
}

/** Tipos que se eligen al registrar (ADR-087). Se guardan tal cual en `category`: el portal y los informes los muestran. */
export const INCIDENT_CATEGORIES = ["Retraso", "Accidente", "Daño", "Mecánico", "Documentación", "Clima", "Otro"] as const;
export const INCIDENT_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const satisfies readonly IncidentPriority[];

/** Lo que llega de un formulario o de la cola sin conexión: un tipo fuera de la lista queda como «Otro». */
export function toIncidentCategory(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Retraso";
  return (INCIDENT_CATEGORIES as readonly unknown[]).includes(value) ? (value as string) : "Otro";
}

/** Sin gravedad (acciones encoladas antes) o con una inventada: media, como hasta ahora. */
export function toIncidentPriority(value: unknown): IncidentPriority {
  return (INCIDENT_PRIORITIES as readonly unknown[]).includes(value) ? (value as IncidentPriority) : "MEDIUM";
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

/** Plazo para resolver según la prioridad, en horas. La fecha límite se puede cambiar en cada incidencia. */
export const INCIDENT_DUE_HOURS: Record<IncidentPriority, number> = { CRITICAL: 4, HIGH: 24, MEDIUM: 72, LOW: 168 };

const HOUR = 3_600_000;
const FINISHED: IncidentStatus[] = ["RESOLVED", "CLOSED"];

export function isIncidentFinished(status: IncidentStatus): boolean {
  return FINISHED.includes(status);
}

type IncidentDue = { priority: IncidentPriority; createdAt: Date; dueAt: Date | null };

/** La columna `dueAt` solo guarda la fecha que alguien cambió: sin ella, sale de la prioridad y de la hora del reporte. */
export function incidentDueAt({ priority, createdAt, dueAt }: IncidentDue): Date {
  return dueAt ?? new Date(createdAt.getTime() + INCIDENT_DUE_HOURS[priority] * HOUR);
}

export function isIncidentOverdue(incident: IncidentDue & { status: IncidentStatus }, now: Date = new Date()): boolean {
  return !isIncidentFinished(incident.status) && incidentDueAt(incident) < now;
}

/** La misma condición para consultar; úsela siempre junto al `tenantId`. */
export function overdueIncidentWhere(now: Date) {
  const priorities = Object.keys(INCIDENT_DUE_HOURS) as IncidentPriority[];
  return {
    status: { notIn: [...FINISHED] },
    OR: [
      { dueAt: { lt: now } },
      ...priorities.map((priority) => ({
        dueAt: null,
        priority,
        createdAt: { lt: new Date(now.getTime() - INCIDENT_DUE_HOURS[priority] * HOUR) },
      })),
    ],
  };
}
