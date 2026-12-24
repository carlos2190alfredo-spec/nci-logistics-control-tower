import type { IncidentPriority, ProofStatus, TripStatus } from "@/generated/prisma";
import { dispatchPhaseOf } from "@/lib/domain/dispatch-phase";
import { compareServicesDue, serviceDueSummary, type ServiceDue } from "@/lib/fleet/service-due";

/**
 * Bandeja «Requiere atención hoy» (Fase 2, ADR-039). PURO y determinista: recibe lo que el
 * Resumen ya carga y devuelve qué merece una acción humana ahora, ordenado por urgencia.
 * No usa IA ni escribe nada. `now` es inyectable para pruebas.
 */

export type AttentionSeverity = "critical" | "warning";

export type AttentionKind =
  | "delivery_failed"
  | "information_required"
  | "unassigned_soon"
  | "late_departure"
  | "proof_to_approve"
  | "request_waiting"
  | "incident_open"
  | "message_to_review"
  | "service_due";

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  severity: AttentionSeverity;
  title: string;
  detail: string;
  /** Ruta relativa al tenant (`/trips`, `/requests`, `/incidents`), sin el prefijo `/t/<slug>`. */
  path: string;
  /** Orden interno: menor = más urgente. */
  rank: number;
};

export type AttentionTrip = {
  id: string;
  reference: string;
  status: TripStatus;
  scheduledAt: Date;
  proof?: { status: ProofStatus } | null;
};
export type AttentionRequest = { id: string; reference: string; status: string; createdAt: Date };
export type AttentionIncident = {
  id: string;
  category: string;
  priority: IncidentPriority;
  status: string;
  trip?: { reference: string } | null;
};

export const ATTENTION_LIMITS = {
  /** Un viaje sin unidad que sale en menos de esto es urgente. */
  unassignedSoonHours: 24,
  unassignedCriticalHours: 2,
  /** Tolerancia antes de avisar que una unidad asignada no ha salido. */
  lateDepartureMinutes: 30,
  /** Una solicitud sin atender por más de esto aparece en la bandeja. */
  requestWaitingHours: 4,
  maxItems: 10,
  /** Los servicios de flota no deben desplazar lo operativo del día: se muestran pocos y el resto se resume. */
  maxServiceItems: 3,
} as const;

const HOUR = 3_600_000;
const MINUTE = 60_000;

export function buildAttentionItems(
  input: {
    trips: readonly AttentionTrip[];
    requests?: readonly AttentionRequest[];
    incidents?: readonly AttentionIncident[];
    /** Mensajes del conductor para clientes sin publicar (ADR-077); solo para quien puede revisarlos. */
    messagesToReview?: number;
    /** Servicios de flota vencidos o por vencer (solo si el tenant tiene el módulo de mantenimiento y el rol lo ve). */
    servicesDue?: readonly (Pick<ServiceDue, "assetType" | "assetCode" | "state" | "daysLeft"> & Partial<Pick<ServiceDue, "kmLeft">>)[];
  },
  now: Date = new Date(),
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const t = now.getTime();

  for (const trip of input.trips) {
    const phase = dispatchPhaseOf(trip.status);
    const untilDeparture = trip.scheduledAt.getTime() - t;

    if (trip.status === "DELIVERY_FAILED") {
      items.push({ id: `trip:${trip.id}:failed`, kind: "delivery_failed", severity: "critical", rank: 0, path: `/trips?fase=requiere_atencion&viaje=${trip.id}#trip-${trip.id}`,
        title: `Entrega fallida · ${trip.reference}`, detail: "Coordine un nuevo intento o el retorno de la carga." });
    } else if (trip.status === "INFORMATION_REQUIRED") {
      items.push({ id: `trip:${trip.id}:info`, kind: "information_required", severity: "warning", rank: 30, path: `/trips?fase=requiere_atencion&viaje=${trip.id}#trip-${trip.id}`,
        title: `Falta información · ${trip.reference}`, detail: "El viaje espera un dato para continuar." });
    }

    if (phase === "por_asignar" && untilDeparture <= ATTENTION_LIMITS.unassignedSoonHours * HOUR) {
      const critical = untilDeparture <= ATTENTION_LIMITS.unassignedCriticalHours * HOUR;
      items.push({ id: `trip:${trip.id}:unassigned`, kind: "unassigned_soon", severity: critical ? "critical" : "warning", rank: critical ? 5 : 20, path: `/trips?fase=por_asignar&viaje=${trip.id}#trip-${trip.id}`,
        title: `Sin unidad asignada · ${trip.reference}`,
        detail: untilDeparture < 0 ? "La hora programada ya pasó." : "Sale en menos de 24 horas." });
    }

    if (phase === "asignado" && untilDeparture < -ATTENTION_LIMITS.lateDepartureMinutes * MINUTE) {
      items.push({ id: `trip:${trip.id}:late`, kind: "late_departure", severity: "warning", rank: 25, path: `/trips?fase=asignado&viaje=${trip.id}#trip-${trip.id}`,
        title: `No ha salido · ${trip.reference}`, detail: "Pasó la hora programada y la unidad sigue sin iniciar." });
    }

    if (trip.proof?.status === "SUBMITTED") {
      items.push({ id: `trip:${trip.id}:proof`, kind: "proof_to_approve", severity: "warning", rank: 35, path: `/trips?fase=por_cerrar&viaje=${trip.id}#trip-${trip.id}`,
        title: `Prueba de entrega por aprobar · ${trip.reference}`, detail: "El conductor ya la envió." });
    }
  }

  for (const request of input.requests ?? []) {
    if (!["REQUESTED", "UNDER_REVIEW"].includes(request.status)) continue;
    if (t - request.createdAt.getTime() >= ATTENTION_LIMITS.requestWaitingHours * HOUR) {
      items.push({ id: `request:${request.id}`, kind: "request_waiting", severity: "warning", rank: 40, path: "/requests",
        title: `Solicitud sin atender · ${request.reference}`, detail: "Lleva más de 4 horas esperando respuesta." });
    }
  }

  for (const incident of input.incidents ?? []) {
    if (!["OPEN", "ACKNOWLEDGED", "IN_PROGRESS"].includes(incident.status)) continue;
    if (incident.priority === "CRITICAL" || incident.priority === "HIGH") {
      items.push({ id: `incident:${incident.id}`, kind: "incident_open", severity: incident.priority === "CRITICAL" ? "critical" : "warning",
        rank: incident.priority === "CRITICAL" ? 1 : 22, path: "/incidents",
        title: `Incidencia ${incident.priority === "CRITICAL" ? "crítica" : "alta"} · ${incident.trip?.reference ?? incident.category}`,
        detail: "Requiere seguimiento." });
    }
  }

  const toReview = input.messagesToReview ?? 0;
  if (toReview > 0) {
    items.push({ id: "incident:messages", kind: "message_to_review", severity: "warning", rank: 24, path: "/incidents?ver=revisar",
      title: `${toReview} mensaje${toReview === 1 ? "" : "s"} para clientes por revisar`,
      detail: "El cliente no los ve hasta que se publiquen." });
  }

  // Servicios de flota: van DESPUÉS de lo operativo del día (rangos ≥ 42), los más atrasados primero, y a lo sumo
  // `maxServiceItems`; si hay más, una sola fila los resume.
  const services = [...(input.servicesDue ?? [])].sort(compareServicesDue);
  services.slice(0, ATTENTION_LIMITS.maxServiceItems).forEach((service, index) => {
    const overdue = service.state === "overdue";
    items.push({ id: `service:${service.assetType}:${service.assetCode}`, kind: "service_due", severity: "warning", rank: (overdue ? 42 : 50) + index / 100, path: "/maintenance",
      title: `${overdue ? "Servicio vencido" : "Servicio por vencer"} · ${service.assetCode}`,
      detail: `${serviceDueSummary(service)}. Programe la orden de mantenimiento.` });
  });
  if (services.length > ATTENTION_LIMITS.maxServiceItems) {
    const rest = services.length - ATTENTION_LIMITS.maxServiceItems;
    items.push({ id: "service:more", kind: "service_due", severity: "warning", rank: 55, path: "/maintenance",
      title: `${rest} servicio${rest === 1 ? "" : "s"} de flota más por vencer`, detail: "Vea la lista completa en Mantenimiento." });
  }

  return items.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id)).slice(0, ATTENTION_LIMITS.maxItems);
}
