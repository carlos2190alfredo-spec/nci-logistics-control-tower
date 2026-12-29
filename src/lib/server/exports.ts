/**
 * Arma los CSV de la empresa. Quién puede pedir cada uno lo decide la ruta; aquí cada consulta lleva el `tenantId` de
 * la sesión verificada. Ninguno entrega una parte como si fuera el total: si no cabe, se rechaza (DB-15), y un filtro
 * que no se entiende tampoco se ignora, porque saldría más de lo pedido.
 */
import { chargeTime } from "@/lib/containers/clocks";
import { incidentDueAt, isIncidentOverdue } from "@/lib/domain/incident-followup";
import { parseTripFilters, requestedPeriod, tripFilterParams, tripFilterWhere } from "@/lib/domain/trip-filters";
import { toCsv, type CsvColumn } from "@/lib/export/csv";
import { itbmsMinor, minorToPlain } from "@/lib/finance/billing";
import { periodSearchParams, type ResolvedPeriod } from "@/lib/finance/period";
import { auditActorNames, auditActors, auditFilterParams, auditLogOrder, auditLogWhere, parseAuditFilters } from "@/lib/server/audit-log-data";
import { getDb } from "@/lib/server/db";
import { auditActionLabel, auditEntityLabel } from "@/lib/ui/audit-labels";
import { containerChargeLabel, containerChargeStatusLabel } from "@/lib/ui/containers";
import { actorRoleLabel, incidentPriorityLabel, incidentStatusLabel, tripStatusLabel } from "@/lib/ui/status";

/** Tope de filas de un CSV (se arma en memoria). */
export const MAX_EXPORT_ROWS = 5000;

export type ExportOutcome =
  | { csv: string; filename: string; filters: Record<string, string> }
  | { error: string; status: 400 | 422 };

export type ExportRequest = { tenant: { id: string; slug: string }; params: URLSearchParams; now?: Date };

const tooMany = (advice: string): ExportOutcome => ({
  error: `Hay más de ${MAX_EXPORT_ROWS} registros y el archivo saldría incompleto. ${advice}`,
  status: 422,
});
const narrowPeriod = "Acote el periodo o los filtros e intente de nuevo.";

/** En una descarga no hay dónde mostrar el aviso: un dato inválido se rechaza. */
const invalid = (message: string): ExportOutcome => ({ error: message.replace("; se muestra todo el historial.", "."), status: 400 });

const within = (period: ResolvedPeriod) =>
  period.from || period.toExclusive
    ? { ...(period.from ? { gte: period.from } : {}), ...(period.toExclusive ? { lt: period.toExclusive } : {}) }
    : undefined;

const file = <T>(tenantSlug: string, name: string, rows: T[], columns: CsvColumn<T>[], filters: Record<string, string>): ExportOutcome => ({
  csv: toCsv(rows, columns),
  filename: `${tenantSlug}-${name}.csv`,
  filters,
});

/** Viajes: todos, o solo los terminados (`alcance=historial`), con los mismos filtros que el historial. */
export async function exportTrips({ tenant, params, now }: ExportRequest): Promise<ExportOutcome> {
  const history = params.get("alcance") === "historial";
  const filters = parseTripFilters(Object.fromEntries(params), { history, now });
  if (filters.error) return invalid(filters.error);
  const trips = await getDb().trip.findMany({
    where: tripFilterWhere(tenant.id, filters, { history }),
    include: {
      customerAccount: { select: { name: true } },
      serviceType: { select: { name: true } },
      driver: { select: { name: true } },
      vehicle: { select: { code: true, plate: true } },
      equipment: { select: { code: true, plate: true } },
      serviceRequest: { select: { reference: true } },
      proof: { select: { receiverName: true, deliveredAt: true } },
    },
    orderBy: history ? [{ updatedAt: "desc" }, { id: "desc" }] : [{ scheduledAt: "desc" }, { id: "desc" }],
    take: MAX_EXPORT_ROWS + 1,
  });
  if (trips.length > MAX_EXPORT_ROWS) return tooMany(narrowPeriod);
  const columns: CsvColumn<(typeof trips)[number]>[] = [
    { header: "Referencia", value: (t) => t.reference },
    { header: "Estado", value: (t) => tripStatusLabel[t.status] ?? t.status },
    { header: "Cliente", value: (t) => t.customerAccount.name },
    { header: "Tipo de servicio", value: (t) => t.serviceType.name },
    { header: "Origen", value: (t) => t.origin },
    { header: "Destino", value: (t) => t.destination },
    { header: "Conductor", value: (t) => t.driver?.name },
    { header: "Vehículo", value: (t) => t.vehicle?.code },
    { header: "Placa", value: (t) => t.vehicle?.plate },
    { header: "Equipo", value: (t) => t.equipment?.code },
    { header: "Placa del equipo", value: (t) => t.equipment?.plate },
    { header: "Solicitud", value: (t) => t.serviceRequest?.reference },
    { header: "Programado", value: (t) => t.scheduledAt },
    { header: "Entregado", value: (t) => t.proof?.deliveredAt },
    { header: "Receptor", value: (t) => t.proof?.receiverName },
    { header: "Creado", value: (t) => t.createdAt },
    { header: "Actualizado", value: (t) => t.updatedAt },
  ];
  return file(tenant.slug, history ? "historial-de-viajes" : "viajes", trips, columns, tripFilterParams(filters));
}

/** Incidencias con su seguimiento; el periodo mira la fecha en que se registraron. */
export async function exportIncidents({ tenant, params, now }: ExportRequest): Promise<ExportOutcome> {
  const period = requestedPeriod(Object.fromEntries(params), now);
  if (period.error) return invalid(period.error);
  const createdAt = within(period);
  const incidents = await getDb().incident.findMany({
    where: { tenantId: tenant.id, ...(createdAt ? { createdAt } : {}) },
    include: { trip: { select: { reference: true } }, customerAccount: { select: { name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_EXPORT_ROWS + 1,
  });
  if (incidents.length > MAX_EXPORT_ROWS) return tooMany(narrowPeriod);
  const at = now ?? new Date();
  const columns: CsvColumn<(typeof incidents)[number]>[] = [
    { header: "Categoría", value: (i) => i.category },
    { header: "Estado", value: (i) => incidentStatusLabel[i.status] ?? i.status },
    { header: "Prioridad", value: (i) => incidentPriorityLabel[i.priority] ?? i.priority },
    { header: "Viaje", value: (i) => i.trip?.reference },
    { header: "Cliente", value: (i) => i.customerAccount?.name },
    { header: "Descripción interna", value: (i) => i.internalDescription },
    { header: "Mensaje al cliente", value: (i) => i.customerMessage },
    { header: "Visible al cliente", value: (i) => (i.visibleToCustomer ? "Sí" : "No") },
    { header: "Causa raíz", value: (i) => i.rootCause },
    { header: "Medidas correctivas", value: (i) => i.correctiveAction },
    { header: "Nota de seguimiento", value: (i) => i.resolution },
    { header: "Fecha límite", value: (i) => incidentDueAt(i) },
    { header: "Vencida", value: (i) => (isIncidentOverdue(i, at) ? "Sí" : "No") },
    { header: "Resuelta el", value: (i) => i.resolvedAt },
    { header: "Creada", value: (i) => i.createdAt },
  ];
  return file(tenant.slug, "incidencias", incidents, columns, periodSearchParams(period));
}

/** Viajes marcados como facturados; el periodo mira la fecha en que se marcaron. Referencial: no son facturas. */
export async function exportBilled({ tenant, params, now }: ExportRequest): Promise<ExportOutcome> {
  const period = requestedPeriod(Object.fromEntries(params), now);
  if (period.error) return invalid(period.error);
  const markedAt = within(period);
  const marks = await getDb().tripBillingMark.findMany({
    where: { tenantId: tenant.id, ...(markedAt ? { markedAt } : {}) },
    include: {
      trip: { select: { reference: true, origin: true, destination: true, customerAccount: { select: { name: true } }, serviceType: { select: { name: true } } } },
    },
    orderBy: [{ markedAt: "desc" }, { id: "desc" }],
    take: MAX_EXPORT_ROWS + 1,
  });
  if (marks.length > MAX_EXPORT_ROWS) return tooMany(narrowPeriod);
  const names = await auditActorNames(marks.map((mark) => mark.markedById));
  const columns: CsvColumn<(typeof marks)[number]>[] = [
    { header: "Referencia", value: (m) => m.trip.reference },
    { header: "Cliente", value: (m) => m.trip.customerAccount.name },
    { header: "Servicio", value: (m) => m.trip.serviceType.name },
    { header: "Origen", value: (m) => m.trip.origin },
    { header: "Destino", value: (m) => m.trip.destination },
    { header: "Moneda", value: (m) => m.currency },
    { header: "Monto", value: (m) => minorToPlain(m.amountMinor) },
    { header: "ITBMS 7% (referencial)", value: (m) => minorToPlain(itbmsMinor(m.amountMinor)) },
    { header: "Total referencial", value: (m) => minorToPlain(m.amountMinor + itbmsMinor(m.amountMinor)) },
    { header: "Factura", value: (m) => m.invoiceRef },
    { header: "Marcado el", value: (m) => m.markedAt },
    { header: "Marcado por", value: (m) => (m.markedById ? names.get(m.markedById) : undefined) },
  ];
  return file(tenant.slug, "facturado", marks, columns, periodSearchParams(period));
}

/** Cargos de contenedores; el periodo mira la fecha en que se registraron. */
export async function exportContainerCharges({ tenant, params, now }: ExportRequest): Promise<ExportOutcome> {
  const period = requestedPeriod(Object.fromEntries(params), now);
  if (period.error) return invalid(period.error);
  const createdAt = within(period);
  const db = getDb();
  const charges = await db.containerCharge.findMany({
    where: { tenantId: tenant.id, ...(createdAt ? { createdAt } : {}) },
    include: { container: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_EXPORT_ROWS + 1,
  });
  if (charges.length > MAX_EXPORT_ROWS) return tooMany(narrowPeriod);
  // Cliente y viaje se guardan por identificador, sin relación: se resuelven dentro de la misma empresa.
  const ids = (values: (string | null)[]) => [...new Set(values.filter((id): id is string => Boolean(id)))];
  const [customers, trips] = await Promise.all([
    db.customerAccount.findMany({
      where: { tenantId: tenant.id, id: { in: ids(charges.map((c) => c.container.customerAccountId)) } },
      select: { id: true, name: true },
    }),
    db.trip.findMany({ where: { tenantId: tenant.id, id: { in: ids(charges.map((c) => c.container.tripId)) } }, select: { id: true, reference: true } }),
  ]);
  const customerName = new Map(customers.map((c) => [c.id, c.name]));
  const tripReference = new Map(trips.map((t) => [t.id, t.reference]));
  const at = now ?? new Date();
  const rows = charges.map((charge) => ({
    ...charge,
    time: chargeTime({ ...charge, ratePerDay: charge.ratePerDay === null ? null : Number(charge.ratePerDay) }, charge.container, at),
  }));
  const open = (status: string) => status === "PROYECTADO" || status === "EN_CURSO";
  const money = (amount: { toString(): string } | null | undefined) => (amount == null ? undefined : Number(amount).toFixed(2));
  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Contenedor", value: (c) => c.container.reference },
    { header: "Número", value: (c) => c.container.containerNumber },
    { header: "Cliente", value: (c) => customerName.get(c.container.customerAccountId ?? "") },
    { header: "Viaje", value: (c) => tripReference.get(c.container.tripId ?? "") },
    { header: "Cargo", value: (c) => containerChargeLabel[c.type] ?? c.type },
    { header: "Estado", value: (c) => containerChargeStatusLabel[c.status] ?? c.status },
    { header: "Inicio", value: (c) => c.startAt },
    { header: "Fin", value: (c) => c.endAt },
    { header: "Días libres", value: (c) => c.freeDays },
    { header: "Días cobrables", value: (c) => c.time?.chargeableDays },
    { header: "Tarifa por día", value: (c) => money(c.ratePerDay) },
    // Un cargo abierto todavía crece: su monto es el calculado al momento de la descarga.
    { header: "Monto proyectado", value: (c) => money(open(c.status) ? c.time?.amount : c.projectedAmount) },
    { header: "Monto real", value: (c) => money(c.actualAmount) },
    { header: "Moneda", value: (c) => c.currency },
    { header: "Facturable", value: (c) => (c.billable ? "Sí" : "No") },
    { header: "Responsable", value: (c) => c.responsible },
    { header: "Evidencia", value: (c) => c.evidenceRef },
    { header: "Observaciones", value: (c) => c.notes },
    { header: "Registrado", value: (c) => c.createdAt },
  ];
  return file(tenant.slug, "cargos-de-contenedores", rows, columns, periodSearchParams(period));
}

/** La actividad de la empresa, con los filtros de la pantalla. Sin los valores antes/después. */
export async function exportAudit({ tenant, params, now }: ExportRequest): Promise<ExportOutcome> {
  const filters = parseAuditFilters(Object.fromEntries(params), now);
  if (filters.error) return invalid(filters.error);
  const logs = await getDb().auditLog.findMany({ where: auditLogWhere(tenant.id, filters), orderBy: auditLogOrder, take: MAX_EXPORT_ROWS + 1 });
  if (logs.length > MAX_EXPORT_ROWS) return tooMany(narrowPeriod);
  const { names, emails } = await auditActors(logs.map((log) => log.actorId));
  const columns: CsvColumn<(typeof logs)[number]>[] = [
    { header: "Fecha", value: (l) => l.createdAt },
    { header: "Acción", value: (l) => auditActionLabel(l.action) },
    { header: "Registro", value: (l) => auditEntityLabel(l.entity) },
    { header: "Identificador", value: (l) => l.entityId },
    { header: "Persona", value: (l) => (l.actorId ? (names.get(l.actorId) ?? "Desconocido") : "Sistema") },
    { header: "Correo", value: (l) => (l.actorId ? emails.get(l.actorId) : undefined) },
    { header: "Rol", value: (l) => (l.actorRole ? actorRoleLabel(l.actorRole) : undefined) },
    { header: "Durante soporte", value: (l) => (l.supportSessionId ? "Sí" : "No") },
  ];
  return file(tenant.slug, "actividad", logs, columns, auditFilterParams(filters));
}
