import type { ContainerStatus, IncidentPriority, ProofStatus, TripStatus } from "@/generated/prisma";
import { CONTAINER_SEQUENCE } from "@/lib/containers/lifecycle";
import { daysFromTo, eventDay, tenantLocalDate } from "@/lib/datetime";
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
  | "incident_overdue"
  | "message_to_review"
  | "container_deadline"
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

/** Sin resolver y con la fecha límite pasada (la consulta ya lo comprueba). */
export type AttentionOverdueIncident = Pick<AttentionIncident, "id" | "category" | "priority" | "trip">;

export type AttentionContainer = {
  id: string;
  reference: string;
  containerNumber?: string | null;
  status: ContainerStatus;
  pickupDeadline: Date | null;
  returnDeadline: Date | null;
  gateOutAt: Date | null;
  emptyReturnedAt: Date | null;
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
  /** Un retiro o una devolución de contenedor avisa desde estos días de calendario antes del límite. */
  containerDueDays: 3,
  maxContainerItems: 3,
  maxOverdueIncidents: 3,
} as const;

const HOUR = 3_600_000;
const MINUTE = 60_000;

/** El límite que sigue pendiente y vence antes: el de retiro si aún no salió, el de devolución si no ha vuelto. */
export function nextContainerDeadline(container: AttentionContainer): { what: "Retiro" | "Devolución"; date: Date } | null {
  if (container.status === "CANCELADO" || container.status === "EXPEDIENTE_CERRADO") return null;
  const reached = (status: ContainerStatus) => CONTAINER_SEQUENCE.indexOf(container.status) >= CONTAINER_SEQUENCE.indexOf(status);
  const pending: { what: "Retiro" | "Devolución"; date: Date }[] = [];
  if (container.pickupDeadline && !container.gateOutAt && !reached("RETIRADO")) pending.push({ what: "Retiro", date: container.pickupDeadline });
  if (container.returnDeadline && !container.emptyReturnedAt && !reached("VACIO_DEVUELTO")) {
    pending.push({ what: "Devolución", date: container.returnDeadline });
  }
  return pending.sort((a, b) => a.date.getTime() - b.date.getTime())[0] ?? null;
}

export function buildAttentionItems(
  input: {
    trips: readonly AttentionTrip[];
    requests?: readonly AttentionRequest[];
    incidents?: readonly AttentionIncident[];
    overdueIncidents?: readonly AttentionOverdueIncident[];
    /** Mensajes del conductor para clientes sin publicar (ADR-077); solo para quien puede revisarlos. */
    messagesToReview?: number;
    /** Contenedores abiertos con límite de retiro o de devolución; solo para quien puede verlos. */
    containers?: readonly AttentionContainer[];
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

  // Las vencidas sustituyen a su aviso por prioridad, para no salir dos veces.
  const overdue = input.overdueIncidents ?? [];
  const overdueIds = new Set(overdue.map((incident) => incident.id));
  overdue.slice(0, ATTENTION_LIMITS.maxOverdueIncidents).forEach((incident, index) => {
    const critical = incident.priority === "CRITICAL";
    items.push({ id: `incident:${incident.id}`, kind: "incident_overdue", severity: critical ? "critical" : "warning",
      rank: (critical ? 1 : 19) + index / 100, path: "/incidents",
      title: `Incidencia vencida · ${incident.trip?.reference ?? incident.category}`,
      detail: "Pasó su fecha límite sin resolverse." });
  });
  if (overdue.length > ATTENTION_LIMITS.maxOverdueIncidents) {
    const rest = overdue.length - ATTENTION_LIMITS.maxOverdueIncidents;
    items.push({ id: "incident:overdue-more", kind: "incident_overdue", severity: "warning", rank: 29, path: "/incidents",
      title: `${rest} incidencia${rest === 1 ? " vencida" : "s vencidas"} más`, detail: "Vea la lista en Incidencias." });
  }

  for (const incident of input.incidents ?? []) {
    if (overdueIds.has(incident.id)) continue;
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

  // Contenedores: lo vencido (ya puede estar generando cargos) va con lo crítico; a lo sumo `maxContainerItems` filas.
  const today = tenantLocalDate(now);
  const deadlines = (input.containers ?? [])
    .flatMap((container) => {
      const next = nextContainerDeadline(container);
      if (!next) return [];
      const days = daysFromTo(today, eventDay(next.date));
      return days <= ATTENTION_LIMITS.containerDueDays ? [{ container, what: next.what, days }] : [];
    })
    .sort((a, b) => a.days - b.days || a.container.reference.localeCompare(b.container.reference));
  deadlines.slice(0, ATTENTION_LIMITS.maxContainerItems).forEach(({ container, what, days }, index) => {
    const when = days < 0 ? `Venció hace ${-days} día${days === -1 ? "" : "s"}` : days === 0 ? "Vence hoy" : days === 1 ? "Vence mañana" : `Vence en ${days} días`;
    items.push({ id: `container:${container.id}`, kind: "container_deadline", severity: days < 0 ? "critical" : "warning",
      rank: (days < 0 ? 8 : days <= 1 ? 21 : 27) + index / 100, path: `/containers/${container.id}`,
      title: `${what} ${days >= 0 ? "por vencer" : what === "Retiro" ? "vencido" : "vencida"} · ${container.reference}`,
      detail: `${when}${container.containerNumber ? ` (${container.containerNumber})` : ""}.` });
  });
  if (deadlines.length > ATTENTION_LIMITS.maxContainerItems) {
    const rest = deadlines.length - ATTENTION_LIMITS.maxContainerItems;
    items.push({ id: "container:more", kind: "container_deadline", severity: "warning", rank: 28, path: "/containers",
      title: `${rest} contenedor${rest === 1 ? "" : "es"} más con fecha límite cercana`, detail: "Vea la lista en Contenedores." });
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
