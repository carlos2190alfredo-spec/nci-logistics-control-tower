import { tenantDayBounds } from "@/lib/datetime";
import { INCIDENT_CATEGORIES } from "@/lib/domain/incident-followup";
import { getDb } from "@/lib/server/db";
import type { CopilotReport } from "./report";

/**
 * Datos del copiloto, siempre filtrados por `tenantId`. Cada constructor entrega dos cosas:
 * - `local`: el informe calculado aquí, con nombres, que se muestra a la propia empresa.
 * - `external`: lo único que puede salir hacia un proveedor externo (INT-04). Es una lista de campos permitidos:
 *   totales, valores de enumeraciones y seudónimos. Nunca nombres, direcciones ni texto escrito por personas.
 */
export type CopilotData = {
  local: CopilotReport;
  external: Record<string, unknown>;
  /** Seudónimo → nombre, para rearmar la respuesta sin que el nombre haya salido. */
  pseudonyms: Map<string, string>;
};

const DAY_MS = 86_400_000;
/** Solo los tipos de la lista salen con su nombre; cualquier otra cosa es texto libre (podría llevar datos) y sale como «Otro». */
const KNOWN_INCIDENT_CATEGORIES = new Set<string>(INCIDENT_CATEGORIES);

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function pseudonymizer() {
  const byName = new Map<string, string>();
  const pseudonyms = new Map<string, string>();
  const alias = (name: string) => {
    let value = byName.get(name);
    if (!value) {
      value = `Conductor ${byName.size + 1}`;
      byName.set(name, value);
      pseudonyms.set(value, name);
    }
    return value;
  };
  return { alias, pseudonyms };
}

function tally(values: string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
}

export async function buildOperationsData(tenantId: string, now = new Date()): Promise<CopilotData> {
  const db = getDb();
  // "Hoy" es el día de la empresa (Panamá), no el de la zona del servidor.
  const today = tenantDayBounds(now);
  const open = { tenantId, status: { notIn: ["CANCELLED" as const, "CLOSED" as const] } };
  const [activeTrips, withoutDriver, withoutSchedule, pendingEvidence, recentIncidents, openAlerts, tripsToday] =
    await Promise.all([
      db.trip.count({ where: open }),
      db.trip.count({ where: { ...open, driverId: null } }),
      db.driver.count({ where: { tenantId, status: "AVAILABLE", workSchedules: { none: {} } } }),
      db.trip.count({ where: { tenantId, status: "EVIDENCE_PENDING" } }),
      db.incident.count({ where: { tenantId, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } } }),
      db.operationalAlert.count({ where: { tenantId, resolvedAt: null } }),
      db.trip.findMany({
        where: { ...open, scheduledAt: { gte: today?.start ?? now, lt: today?.end ?? new Date(now.getTime() + DAY_MS) } },
        select: { status: true, driver: { select: { name: true } } },
        take: 20,
        orderBy: { scheduledAt: "asc" },
      }),
    ]);

  const { alias, pseudonyms } = pseudonymizer();
  const tripsByDriver = tally(tripsToday.flatMap((trip) => (trip.driver ? [trip.driver.name] : [])));

  const points = [
    openAlerts ? count(openAlerts, "alerta abierta.", "alertas abiertas.") : null,
    recentIncidents ? count(recentIncidents, "incidencia en 30 días.", "incidencias en 30 días.") : null,
    withoutSchedule ? count(withoutSchedule, "conductor disponible sin horario.", "conductores disponibles sin horario.") : null,
    ...Object.entries(tripsByDriver).map(([name, n]) => `${name}: ${count(n, "viaje hoy.", "viajes hoy.")}`),
  ].filter((value): value is string => value !== null);
  const actions = [
    withoutDriver ? "Asignar conductor a los viajes que no lo tienen." : null,
    pendingEvidence ? "Revisar las evidencias pendientes." : null,
    openAlerts ? "Atender las alertas abiertas." : null,
  ].filter((value): value is string => value !== null);

  return {
    local: {
      resumen: `${count(activeTrips, "viaje activo", "viajes activos")}: ${withoutDriver} sin conductor y ${pendingEvidence} con evidencia pendiente.`,
      puntos: points,
      acciones: actions.length ? actions : ["Sin acciones pendientes."],
      prioridad: withoutDriver && openAlerts ? "ALTA" : actions.length ? "MEDIA" : "BAJA",
    },
    external: {
      viajesActivos: activeTrips,
      viajesSinConductor: withoutDriver,
      evidenciasPendientes: pendingEvidence,
      conductoresSinHorario: withoutSchedule,
      incidencias30Dias: recentIncidents,
      alertasAbiertas: openAlerts,
      viajesDeHoy: tripsToday.map((trip) => ({ estado: trip.status, conductor: trip.driver ? alias(trip.driver.name) : null })),
    },
    pseudonyms,
  };
}

export async function buildFeedbackData(tenantId: string, now = new Date()): Promise<CopilotData> {
  const feedback = await getDb().tenantFeedback.findMany({
    where: { tenantId, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
    select: { type: true, status: true, title: true },
    take: 30,
    orderBy: { createdAt: "desc" },
  });
  const byType = tally(feedback.map((item) => item.type));
  const byStatus = tally(feedback.map((item) => item.status));
  return {
    local: {
      resumen: `${count(feedback.length, "comentario recibido", "comentarios recibidos")} en 30 días.`,
      puntos: feedback.slice(0, 8).map((item) => item.title),
      acciones: byStatus.SUBMITTED ? [`Responder ${count(byStatus.SUBMITTED, "comentario sin revisar.", "comentarios sin revisar.")}`] : ["Sin acciones pendientes."],
      prioridad: byStatus.SUBMITTED ? "MEDIA" : "BAJA",
    },
    external: { total: feedback.length, porTipo: byType, porEstado: byStatus },
    pseudonyms: new Map(),
  };
}

export async function buildIncidentData(tenantId: string, now = new Date()): Promise<CopilotData> {
  const incidents = await getDb().incident.findMany({
    where: { tenantId, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
    select: { category: true, priority: true, trip: { select: { driver: { select: { name: true } } } } },
    take: 100,
    orderBy: { createdAt: "desc" },
  });
  const byCategory = tally(incidents.map((i) => (KNOWN_INCIDENT_CATEGORIES.has(i.category) ? i.category : "Otro")));
  const byPriority = tally(incidents.map((i) => i.priority));
  const byDriver = tally(incidents.flatMap((i) => (i.trip?.driver ? [i.trip.driver.name] : [])));
  const serious = (byPriority.HIGH ?? 0) + (byPriority.CRITICAL ?? 0);
  const { alias, pseudonyms } = pseudonymizer();
  return {
    local: {
      resumen: `${count(incidents.length, "incidencia", "incidencias")} en 30 días; ${serious} de prioridad alta o crítica.`,
      puntos: [
        ...Object.entries(byCategory).map(([name, n]) => `${name}: ${n}.`),
        ...Object.entries(byDriver).map(([name, n]) => `${name}: ${count(n, "incidencia.", "incidencias.")}`),
      ],
      acciones: serious ? ["Revisar primero las incidencias de prioridad alta."] : ["Sin acciones pendientes."],
      prioridad: serious ? "ALTA" : incidents.length ? "MEDIA" : "BAJA",
    },
    external: {
      total: incidents.length,
      porCategoria: byCategory,
      porPrioridad: byPriority,
      porConductor: Object.entries(byDriver).map(([name, n]) => ({ conductor: alias(name), incidencias: n })),
    },
    pseudonyms,
  };
}
