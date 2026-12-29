import { PENDING_CUSTOMER_MESSAGE_WHERE, overdueIncidentWhere } from "@/lib/domain/incident-followup";
import type { Prisma, TenantRole, TripStatus } from "@/generated/prisma";
import { countByDispatchPhase, DISPATCH_PHASES, statusesOfPhase, type DispatchPhaseKey } from "@/lib/domain/dispatch-phase";
import { OPERATIONS_INBOX_REQUEST_STATUSES } from "@/lib/domain/request-state-machine";
import { isUuid } from "@/lib/ids";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { isOperationsPhotoKey, OPERATIONS_OBJECT_KEY_SEGMENT } from "@/lib/domain/proof-evidence";
import { LIST_PAGE_SIZE, pageBounds } from "@/lib/pagination/parse";
import { tripFilterWhere, type TripFilters } from "@/lib/domain/trip-filters";
import { requestSearchWhere, tripSearchWhere } from "@/lib/server/list-search";

export { LIST_PAGE_SIZE };

/**
 * Quien consulta la vista operativa: tenant resuelto en servidor desde la ruta y
 * rol de su membresia verificada. Nunca proviene del navegador.
 */
export type TenantViewer = { tenantId: string; role: TenantRole };

/**
 * Las consultas de la vista operativa (todos los viajes, solicitudes,
 * incidencias, notificaciones) exigen `tenant.view`: ademas del guard de cada
 * pagina, el cargador falla cerrado si lo invoca un rol sin esa vista (p. ej. el
 * conductor).
 */
function assertCanViewOperations(viewer: TenantViewer) {
  if (!hasPermission(viewer.role, "tenant.view")) {
    throw new Error("El rol no tiene acceso a la vista operativa de la empresa.");
  }
}

export async function getTenantRequests(viewer: TenantViewer, search = "") {
  assertCanViewOperations(viewer);
  return getDb().serviceRequest.findMany({
    where: {
      tenantId: viewer.tenantId,
      status: { in: OPERATIONS_INBOX_REQUEST_STATUSES },
      ...(search ? { AND: [requestSearchWhere(search)] } : {}),
    },
    include: { customerAccount: true, serviceType: true },
    orderBy: { createdAt: "desc" },
  });
}

/** Las que ya no esperan nada: rechazadas por operaciones o canceladas por el cliente. La más reciente primero. */
export async function getTenantClosedRequestsPage(viewer: TenantViewer, requested: number, search = "") {
  assertCanViewOperations(viewer);
  const db = getDb();
  const where = {
    tenantId: viewer.tenantId,
    status: { in: ["REJECTED", "CANCELLED"] as ("REJECTED" | "CANCELLED")[] },
    ...(search ? { AND: [requestSearchWhere(search)] } : {}),
  };
  const total = await db.serviceRequest.count({ where });
  const bounds = pageBounds(total, requested);
  const requests = await db.serviceRequest.findMany({
    where,
    include: { customerAccount: true, serviceType: true },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: bounds.skip,
    take: bounds.take,
  });
  return { requests, total, page: bounds.page, pageCount: bounds.pageCount, pageSize: bounds.pageSize };
}

const TERMINAL_TRIP_STATUSES: TripStatus[] = ["CLOSED", "CANCELLED"];
const OVERVIEW_TRIP_CARDS = 3;

const activeTripInclude = {
  customerAccount: true,
  driver: true,
  vehicle: true,
  equipment: true,
  serviceType: { select: { name: true, code: true, requiresEquipment: true } },
  serviceRequest: { select: { cargoDetails: true, priority: true, source: true, internalNotes: true, customerNotes: true } },
  proof: true,
  documents: true,
  // Estado de cada archivo de evidencia (ADR-055): el propietario ve si sigue en revisión de seguridad.
  fileAttachments: {
    select: { id: true, filename: true, status: true, proofId: true, objectKey: true, mimeType: true, rejectedAt: true },
    orderBy: { createdAt: "asc" },
  },
  // La tarjeta toma el último como «el más reciente»: sin orden era cualquiera (COD-22).
  events: { orderBy: { createdAt: "asc" } },
  // Quién llevaba el viaje y desde cuándo: marca las fotos subidas tras un cambio en ruta (ADR-072).
  assignments: { select: { createdAt: true, active: true, notes: true, driver: { select: { userId: true } } }, orderBy: { createdAt: "asc" } },
  stops: { orderBy: { sequence: "asc" } },
  routeEstimates: { orderBy: { createdAt: "asc" } },
  driverRecommendations: true,
} satisfies Prisma.TripInclude;

/** `id` desempata los viajes con la misma hora: sin orden total una página podría repetir u omitir filas. */
const activeTripOrder = [{ scheduledAt: "asc" }, { id: "asc" }] satisfies Prisma.TripOrderByWithRelationInput[];

/** `AND` y no `OR` suelto: quien añade su propio `OR` (la página de un viaje) no puede pisar la búsqueda. */
function activeTripWhere(viewer: TenantViewer, phase: DispatchPhaseKey | null, search = ""): Prisma.TripWhereInput {
  return {
    tenantId: viewer.tenantId,
    status: phase ? { in: statusesOfPhase(phase) } : { notIn: TERMINAL_TRIP_STATUSES },
    ...(search ? { AND: [tripSearchWhere(search)] } : {}),
  };
}

/** El motivo de las excepciones es interno: solo lo ven los roles con `tenant.exceptions.view`, no el despachador. */
function redactExceptionReasons<T extends { events: { reason: string | null }[] }>(viewer: TenantViewer, trips: T[]): T[] {
  if (hasPermission(viewer.role, "tenant.exceptions.view")) return trips;
  return trips.map((trip) => ({ ...trip, events: trip.events.map((event) => ({ ...event, reason: null })) }));
}

/**
 * El inicio pinta tres viajes; de los demás solo necesita estos datos para contar y avisar. Cargar cada viaje activo
 * con sus eventos y documentos crecía con los que nadie cierra (DB-10).
 */
async function overviewTrips(viewer: TenantViewer) {
  const db = getDb();
  const where = activeTripWhere(viewer, null);
  return Promise.all([
    db.trip.findMany({
      where,
      orderBy: activeTripOrder,
      select: { id: true, reference: true, status: true, scheduledAt: true, proof: { select: { status: true } } },
    }),
    db.trip.findMany({
      where,
      orderBy: activeTripOrder,
      take: OVERVIEW_TRIP_CARDS,
      include: { customerAccount: { select: { name: true } }, driver: { select: { name: true } }, vehicle: { select: { plate: true } } },
    }),
  ]);
}

/** Totales reales por estado de los viajes activos (una sola consulta): alimenta pestañas, tablero y paginador. */
async function activeTripCounts(viewer: TenantViewer, search = "") {
  const rows = await getDb().trip.groupBy({ by: ["status"], where: activeTripWhere(viewer, null, search), _count: { _all: true } });
  const phaseCounts = countByDispatchPhase(rows.map((row) => ({ status: row.status, count: row._count._all })));
  return { phaseCounts, totalActive: rows.reduce((sum, row) => sum + row._count._all, 0) };
}

/**
 * Página en la que cae un viaje concreto (enlaces `?viaje=` y `?creado=`, ADR-069). Solo se busca dentro de
 * la empresa y del filtro actual: un identificador ajeno, inventado o de un viaje ya cerrado no devuelve nada.
 */
async function pageOfTrip(
  viewer: TenantViewer,
  phase: DispatchPhaseKey | null,
  target: { tripId?: string | null; reference?: string | null; search?: string },
) {
  const identity = target.tripId && isUuid(target.tripId) ? { id: target.tripId } : target.reference ? { reference: target.reference } : null;
  if (!identity) return null;
  const db = getDb();
  const where = activeTripWhere(viewer, phase, target.search);
  const trip = await db.trip.findFirst({ where: { ...where, ...identity }, select: { id: true, scheduledAt: true } });
  if (!trip) return null;
  const before = await db.trip.count({
    where: { ...where, OR: [{ scheduledAt: { lt: trip.scheduledAt } }, { scheduledAt: trip.scheduledAt, id: { lt: trip.id } }] },
  });
  return Math.floor(before / LIST_PAGE_SIZE) + 1;
}

/**
 * Viajes activos de una página (ADR-069). Los totales son los de toda la empresa, no los de la página.
 * `page` explícita manda; sin ella se abre la página del viaje enlazado, o la primera.
 */
export async function getTenantActiveTripsPage(
  viewer: TenantViewer,
  options: { page: number | null; phase: DispatchPhaseKey | null; tripId?: string | null; reference?: string | null; search?: string },
) {
  assertCanViewOperations(viewer);
  const { phaseCounts, totalActive } = await activeTripCounts(viewer, options.search);
  const total = options.phase ? phaseCounts[options.phase] : totalActive;
  const requested = options.page ?? (await pageOfTrip(viewer, options.phase, options)) ?? 1;
  const bounds = pageBounds(total, requested);
  const trips = await getDb().trip.findMany({
    where: activeTripWhere(viewer, options.phase, options.search),
    include: activeTripInclude,
    orderBy: activeTripOrder,
    skip: bounds.skip,
    take: bounds.take,
  });
  return {
    trips: redactExceptionReasons(viewer, trips),
    total,
    totalActive,
    phaseCounts,
    page: bounds.page,
    pageCount: bounds.pageCount,
    pageSize: bounds.pageSize,
  };
}

/**
 * Tablero de despacho: cada columna trae su total real y las primeras `LIST_PAGE_SIZE` tarjetas, que son
 * exactamente la primera página de la lista filtrada por esa fase; el resto se ve allí.
 */
export async function getTenantDispatchBoard(viewer: TenantViewer, search = "") {
  assertCanViewOperations(viewer);
  const { phaseCounts, totalActive } = await activeTripCounts(viewer, search);
  const columns = await Promise.all(
    DISPATCH_PHASES.map(async (phase) => {
      const trips = phaseCounts[phase.key]
        ? await getDb().trip.findMany({
            where: activeTripWhere(viewer, phase.key, search),
            select: {
              id: true,
              reference: true,
              status: true,
              origin: true,
              destination: true,
              scheduledAt: true,
              customerAccount: { select: { name: true } },
            },
            orderBy: activeTripOrder,
            take: LIST_PAGE_SIZE,
          })
        : [];
      return [phase.key, { total: phaseCounts[phase.key], trips }] as const;
    }),
  );
  return { totalActive, columns: Object.fromEntries(columns) as Record<DispatchPhaseKey, (typeof columns)[number][1]> };
}

export async function getTenantClosedTrips(viewer: TenantViewer, take = 20) {
  assertCanViewOperations(viewer);
  return getDb().trip.findMany({
    where: { tenantId: viewer.tenantId, status: { in: ["CLOSED", "CANCELLED"] } },
    include: { customerAccount: true },
    orderBy: { updatedAt: "desc" },
    take,
  });
}

/**
 * Páginas sin topes (ADR-065): la lista se recorre entera y el total es el real, no el de la página.
 * Una página fuera de rango muestra la última.
 */
export async function getTenantClosedTripsPage(viewer: TenantViewer, options: { page: number; filters: TripFilters }) {
  assertCanViewOperations(viewer);
  const db = getDb();
  const where = tripFilterWhere(viewer.tenantId, options.filters, { history: true });
  const total = await db.trip.count({ where });
  const bounds = pageBounds(total, options.page);
  // La evidencia solo viaja a los roles que pueden abrirla (ADR-059).
  const canViewEvidence = hasPermission(viewer.role, "tenant.evidence.view");
  const trips = await db.trip.findMany({
    where,
    include: {
      customerAccount: true,
      driver: { select: { name: true } },
      vehicle: { select: { code: true } },
      equipment: { select: { code: true } },
      documents: {
        // La evidencia de la entrega y las fotos que adjuntó operaciones.
        where: {
          OR: [{ proofId: { not: null } }, { objectKey: { contains: OPERATIONS_OBJECT_KEY_SEGMENT } }],
          ...(canViewEvidence ? {} : { id: { in: [] } }),
        },
        select: { id: true, filename: true, mimeType: true, proofId: true, objectKey: true },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: bounds.skip,
    take: bounds.take,
  });
  const readable = trips.map((trip) => ({
    ...trip,
    documents: trip.documents.filter((document) => document.proofId || isOperationsPhotoKey(document.objectKey)),
  }));
  return { trips: readable, total, page: bounds.page, pageCount: bounds.pageCount, pageSize: bounds.pageSize };
}

export type IncidentListView = "open" | "resolved" | "review";

export async function getTenantIncidentsPage(viewer: TenantViewer, requested: number, view: IncidentListView = "open") {
  assertCanViewOperations(viewer);
  const where = {
    tenantId: viewer.tenantId,
    // ADR-077: un mensaje por revisar se lista aunque la incidencia ya esté resuelta.
    ...(view === "review" ? PENDING_CUSTOMER_MESSAGE_WHERE : { status: view === "resolved" ? ("RESOLVED" as const) : { not: "RESOLVED" as const } }),
  };
  const total = await getDb().incident.count({ where });
  const bounds = pageBounds(total, requested);
  const incidents = await getDb().incident.findMany({
    where,
    include: { trip: { select: { reference: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: bounds.skip,
    take: bounds.take,
  });
  return { incidents, total, page: bounds.page, pageCount: bounds.pageCount, pageSize: bounds.pageSize };
}

export async function getTenantNotificationsPage(viewer: TenantViewer, requested: number) {
  assertCanViewOperations(viewer);
  const db = getDb();
  const total = await db.notificationDelivery.count({ where: { tenantId: viewer.tenantId } });
  const bounds = pageBounds(total, requested);
  const notifications = await db.notificationDelivery.findMany({
    where: { tenantId: viewer.tenantId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: bounds.skip,
    take: bounds.take,
  });
  return { notifications, total, page: bounds.page, pageCount: bounds.pageCount, pageSize: bounds.pageSize };
}

export async function getTenantVehicles(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  return getDb().vehicle.findMany({
    where: { tenantId: viewer.tenantId, status: { not: "INACTIVE" } },
    orderBy: { plate: "asc" },
  });
}

export async function getTenantEquipment(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  return getDb().equipment.findMany({
    where: { tenantId: viewer.tenantId, status: { not: "INACTIVE" } },
    orderBy: { code: "asc" },
  });
}

export async function getTenantDrivers(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  return getDb().driver.findMany({ where: { tenantId: viewer.tenantId }, orderBy: { name: "asc" } });
}

export async function getTenantIncidents(viewer: TenantViewer, take = 50) {
  assertCanViewOperations(viewer);
  return getDb().incident.findMany({
    where: { tenantId: viewer.tenantId, status: { not: "RESOLVED" } },
    include: { trip: { select: { reference: true } } },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** Sin resolver y pasadas de su fecha límite, las más graves y antiguas primero. */
export async function getTenantOverdueIncidents(viewer: TenantViewer, now: Date = new Date()) {
  assertCanViewOperations(viewer);
  return getDb().incident.findMany({
    where: { tenantId: viewer.tenantId, ...overdueIncidentWhere(now) },
    select: { id: true, category: true, priority: true, trip: { select: { reference: true } } },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
    take: 50,
  });
}

export async function getTenantPendingMessageCount(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  return getDb().incident.count({ where: { tenantId: viewer.tenantId, ...PENDING_CUSTOMER_MESSAGE_WHERE } });
}

export async function getTenantOpenIncidentCount(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  return getDb().incident.count({
    where: { tenantId: viewer.tenantId, status: { not: "RESOLVED" } },
  });
}

export async function getTenantNotifications(viewer: TenantViewer, take = 30) {
  assertCanViewOperations(viewer);
  return getDb().notificationDelivery.findMany({
    where: { tenantId: viewer.tenantId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

export async function getTenantOverview(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  const [requests, [activeTrips, firstTrips], closedTrips, vehicles, equipment, drivers, incidents, openIncidentCount, notifications] =
    await Promise.all([
      getTenantRequests(viewer),
      overviewTrips(viewer),
      getTenantClosedTrips(viewer, 6),
      getTenantVehicles(viewer),
      getTenantEquipment(viewer),
      getTenantDrivers(viewer),
      getTenantIncidents(viewer, 5),
      getTenantOpenIncidentCount(viewer),
      getTenantNotifications(viewer, 5),
    ]);

  const pendingProofs = activeTrips.reduce(
    (n, t) => n + (t.proof && t.proof.status === "SUBMITTED" ? 1 : 0),
    0,
  );

  return {
    requests,
    activeTrips,
    firstTrips,
    closedTrips,
    vehicles,
    equipment,
    drivers,
    incidents,
    openIncidentCount,
    notifications,
    pendingProofs,
  };
}

/** Opciones de los filtros del historial. Incluye lo inactivo: hay viajes antiguos hechos con ello. */
export async function getTripFilterOptions(viewer: TenantViewer) {
  assertCanViewOperations(viewer);
  const db = getDb();
  const where = { tenantId: viewer.tenantId };
  const [customers, drivers, vehicles, equipment] = await Promise.all([
    db.customerAccount.findMany({ where, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.driver.findMany({ where, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    db.vehicle.findMany({ where, select: { id: true, code: true, plate: true }, orderBy: { code: "asc" } }),
    db.equipment.findMany({ where, select: { id: true, code: true, plate: true }, orderBy: { code: "asc" } }),
  ]);
  return { customers, drivers, vehicles, equipment };
}
