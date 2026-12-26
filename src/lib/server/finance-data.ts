import { BASE_CATEGORY, isBillableIncome, minorToPlain } from "@/lib/finance/billing";
import { BILLABLE_INCOME_WHERE } from "@/lib/server/billing-data";
import { getDb } from "@/lib/server/db";
import {
  maintenanceCostByAsset,
  normalizeAssetCode,
  withMaintenanceCost,
  type AssetProfitability,
} from "@/lib/finance/asset-profitability";
import {
  aggregateProfitability,
  summarizeProfitability,
  type ProfitabilitySummary,
} from "@/lib/finance/profitability";

export type TripProfitability = {
  tripId: string;
  reference: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  route: string;
  driverId: string;
  driverName: string;
  driverCode: string;
  vehicleCode: string;
  equipmentCode: string;
  summary: ProfitabilitySummary;
  /**
   * `POR_FACTURAR` = cerrado, sin marca y con base (está en «Listos para facturar»); `SIN_TARIFA` = cerrado al que
   * le falta la base; `null` = todavía sin cerrar.
   */
  billing: "FACTURADO" | "POR_FACTURAR" | "SIN_TARIFA" | "CANCELADO" | null;
  /** Parte de los ingresos que está por facturar (ADR-081). */
  toBill: number;
};

export type GroupProfitability = {
  key: string;
  label: string;
  count: number;
  summary: ProfitabilitySummary;
};

export type TenantProfitability = {
  total: ProfitabilitySummary;
  /** Parte de `total.revenue` que está por facturar: viajes cerrados sin marca (ADR-081). */
  toBill: number;
  trips: TripProfitability[];
  byClient: GroupProfitability[];
  byRoute: GroupProfitability[];
  byDriver: GroupProfitability[];
  /** Por vehículo, con el mantenimiento completado descontado (ADR-046). */
  byVehicle: AssetProfitability[];
  /** Por equipo (remolque, chasis, tanque), con el mantenimiento completado descontado (ADR-046). */
  byEquipment: AssetProfitability[];
  /**
   * Había más líneas financieras que el tope de lectura (ADR-050): los totales serían parciales. Quien muestre o
   * descargue cifras debe avisar o rechazar, nunca presentarlas como completas.
   */
  truncated: boolean;
};

/** Tope de líneas financieras que se leen por consulta y tamaño de página (ADR-050). */
export const MAX_PROFITABILITY_LINES = 50_000;
/** Tope menor para PDF y CSV: se arma todo en memoria y el PDF no se midió con volúmenes grandes (ADR-050). */
export const MAX_DOWNLOAD_LINES = 20_000;
const PROFITABILITY_PAGE_SIZE = 5_000;

export type ProfitabilityOptions = { maxLines?: number; pageSize?: number };

function groupBy(
  trips: TripProfitability[],
  keyOf: (t: TripProfitability) => { key: string; label: string },
): GroupProfitability[] {
  const groups = new Map<string, { label: string; items: TripProfitability[] }>();
  for (const t of trips) {
    const { key, label } = keyOf(t);
    const g = groups.get(key) ?? { label, items: [] };
    g.items.push(t);
    groups.set(key, g);
  }
  const out: GroupProfitability[] = [];
  for (const [key, g] of groups) {
    out.push({
      key,
      label: g.label,
      count: g.items.length,
      summary: aggregateProfitability(g.items.map((i) => i.summary)),
    });
  }
  out.sort((a, b) => b.summary.margin - a.summary.margin || a.label.localeCompare(b.label));
  return out;
}

/** Si dos filas comparten etiqueta, añade el código para distinguirlas. */
function disambiguate(rows: GroupProfitability[], codeByKey: ReadonlyMap<string, string>): GroupProfitability[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.label, (counts.get(r.label) ?? 0) + 1);
  return rows.map((r) => ((counts.get(r.label) ?? 0) > 1 && codeByKey.get(r.key) ? { ...r, label: `${r.label} (${codeByKey.get(r.key)})` } : r));
}

/** Intervalo de instantes `[from, toExclusive)`; `null` en un extremo = sin límite de ese lado. */
export type ProfitabilityRange = { from: Date | null; toExclusive: Date | null };

function instantFilter(range: ProfitabilityRange | undefined) {
  if (!range || (!range.from && !range.toExclusive)) return undefined;
  return { ...(range.from ? { gte: range.from } : {}), ...(range.toExclusive ? { lt: range.toExclusive } : {}) };
}

const TRIP_SELECT = {
  reference: true,
  status: true,
  origin: true,
  destination: true,
  customerAccountId: true,
  serviceTypeId: true,
  customerAccount: { select: { name: true, code: true } },
  driverId: true,
  driver: { select: { name: true, code: true } },
  vehicle: { select: { code: true } },
  equipment: { select: { code: true } },
  billingMark: { select: { id: true } },
} as const;

/**
 * Rentabilidad del tenant: agrega las líneas financieras por viaje y calcula
 * total, por cliente y por ruta, de forma determinista (montos del tenant).
 *
 * Los ingresos son lo que se cobra (ADR-081): facturables y sin impuesto; los de un viaje cancelado no cuentan.
 * Un viaje cerrado sin marca ni línea «Tarifa base» suma además su tarifa vigente, «por facturar», sin escribir nada:
 * así la cifra es la misma que en «Listos para facturar» y la que quedará al marcarlo. Esas tarifas cuentan para el
 * tope de líneas como las demás.
 *
 * `period` (ADR-047) acota los viajes por su fecha programada y el mantenimiento por su fecha de finalización;
 * sin periodo no hay límite. Siempre acotado por `tenantId`.
 */
export async function getTenantProfitability(
  tenantId: string,
  period?: ProfitabilityRange,
  options: ProfitabilityOptions = {},
): Promise<TenantProfitability> {
  const range = instantFilter(period);
  const maxLines = Math.max(1, Math.floor(options.maxLines ?? MAX_PROFITABILITY_LINES));
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? PROFITABILITY_PAGE_SIZE));
  // Lectura por páginas «id mayor que el último» (no un cursor: sobrevive a que la fila desaparezca) hasta `maxLines`;
  // se pide una línea de más para saber si hubo recorte sin adivinar. Sin instantánea entre páginas: líneas que se
  // inserten durante la lectura pueden quedar fuera de esa consulta. Siempre acotado por `tenantId`.
  const entries: Awaited<ReturnType<typeof readPage>> = [];
  async function readPage(take: number, afterId: string | null) {
    return getDb().tripFinancialEntry.findMany({
      where: { tenantId, voidedAt: null, ...(range ? { trip: { scheduledAt: range } } : {}), ...(afterId ? { id: { gt: afterId } } : {}) },
      orderBy: { id: "asc" },
      take,
      include: { trip: { select: TRIP_SELECT } },
    });
  }
  let truncated = false;
  let cursorId: string | null = null;
  for (;;) {
    const take = Math.min(pageSize, maxLines + 1 - entries.length);
    const page = await readPage(take, cursorId);
    entries.push(...page);
    if (entries.length > maxLines) {
      entries.length = maxLines;
      truncated = true;
      break;
    }
    if (page.length < take) break;
    cursorId = page[page.length - 1].id;
  }

  // Viajes cerrados sin marca ni línea base: su tarifa vigente está por facturar.
  const rates = await getDb().rateCard.findMany({
    where: { tenantId, active: true },
    select: { customerAccountId: true, serviceTypeId: true, amountMinor: true },
  });
  const rateByPair = new Map(rates.map((r) => [`${r.customerAccountId}:${r.serviceTypeId}`, r.amountMinor]));
  const unbilled: Awaited<ReturnType<typeof readUnbilled>> = [];
  async function readUnbilled(take: number, afterId: string | null) {
    return getDb().trip.findMany({
      where: {
        tenantId,
        status: "CLOSED",
        billingMark: { is: null },
        OR: rates.map(({ customerAccountId, serviceTypeId }) => ({ customerAccountId, serviceTypeId })),
        NOT: { financialEntries: { some: { tenantId, ...BILLABLE_INCOME_WHERE, category: BASE_CATEGORY } } },
        ...(range ? { scheduledAt: range } : {}),
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take,
      select: { id: true, ...TRIP_SELECT },
    });
  }
  const room = maxLines - entries.length;
  let afterTripId: string | null = null;
  while (rates.length > 0 && !truncated) {
    const take = Math.min(pageSize, room + 1 - unbilled.length);
    const page = await readUnbilled(take, afterTripId);
    unbilled.push(...page);
    if (unbilled.length > room) {
      unbilled.length = room;
      truncated = true;
      break;
    }
    if (page.length < take) break;
    afterTripId = page[page.length - 1].id;
  }

  // Mantenimiento completado con costo, sumado en la base de datos por activo (sin tope de filas: no se trunca) y
  // siempre acotado al tenant. Los códigos de la flota sirven para marcar costos cuyo código no existe en ella.
  const [maintenanceSums, fleetVehicles, fleetEquipment] = await Promise.all([
    getDb().maintenanceOrder.groupBy({
      by: ["assetType", "assetCode"],
      where: { tenantId, status: "COMPLETADO", cost: { not: null }, ...(range ? { completedAt: range } : {}) },
      _sum: { cost: true },
    }),
    getDb().vehicle.findMany({ where: { tenantId }, select: { code: true } }),
    getDb().equipment.findMany({ where: { tenantId }, select: { code: true } }),
  ]);
  const maintenanceLite = maintenanceSums.map((m) => ({
    assetType: m.assetType,
    assetCode: m.assetCode,
    status: "COMPLETADO" as const,
    cost: m._sum.cost === null ? null : Number(m._sum.cost),
  }));
  const vehicleCodes = new Set(fleetVehicles.map((v) => normalizeAssetCode(v.code)));
  const equipmentCodes = new Set(fleetEquipment.map((e) => normalizeAssetCode(e.code)));

  type TripInfo = (typeof entries)[number]["trip"];
  type Line = Parameters<typeof summarizeProfitability>[0][number];
  const byTrip = new Map<string, { trip: TripInfo; lines: Line[] }>();
  function addLine(tripId: string, trip: TripInfo, line: Line) {
    const cur = byTrip.get(tripId) ?? { trip, lines: [] };
    cur.lines.push(line);
    byTrip.set(tripId, cur);
  }
  for (const e of entries) {
    // Un viaje cancelado no se cobra; lo que se gastó en él sí cuenta.
    if (e.kind === "INGRESO" && e.trip.status === "CANCELLED") continue;
    addLine(e.tripId, e.trip, { kind: e.kind, category: e.category, amount: Number(e.amount), billable: e.billable });
  }
  for (const { id, ...trip } of unbilled) {
    // Si entre las dos lecturas apareció su línea base, no se suma dos veces.
    if (byTrip.get(id)?.lines.some((l) => l.category === BASE_CATEGORY && isBillableIncome({ ...l, billable: l.billable !== false }))) continue;
    const rate = rateByPair.get(`${trip.customerAccountId}:${trip.serviceTypeId}`)!;
    addLine(id, trip, { kind: "INGRESO", category: BASE_CATEGORY, amount: Number(minorToPlain(rate)), billable: true });
  }

  const trips: TripProfitability[] = [];
  for (const [tripId, { trip, lines }] of byTrip) {
    const summary = summarizeProfitability(lines);
    // La misma condición que «Listos para facturar»: tarifa activa o línea «Tarifa base».
    const hasBase =
      rateByPair.has(`${trip.customerAccountId}:${trip.serviceTypeId}`) ||
      lines.some((l) => l.category === BASE_CATEGORY && isBillableIncome({ ...l, billable: l.billable !== false }));
    const billing = trip.billingMark
      ? "FACTURADO"
      : trip.status === "CANCELLED"
        ? "CANCELADO"
        : trip.status !== "CLOSED"
          ? null
          : hasBase
            ? "POR_FACTURAR"
            : "SIN_TARIFA";
    trips.push({
      tripId,
      reference: trip.reference,
      customerId: trip.customerAccountId,
      customerCode: trip.customerAccount?.code ?? "",
      customerName: trip.customerAccount?.name ?? "",
      route: `${trip.origin} → ${trip.destination}`,
      driverId: trip.driverId ?? "",
      driverName: trip.driver?.name ?? "",
      driverCode: trip.driver?.code ?? "",
      vehicleCode: trip.vehicle?.code ?? "",
      equipmentCode: trip.equipment?.code ?? "",
      summary,
      billing,
      toBill: billing === "POR_FACTURAR" ? summary.revenue : 0,
    });
  }

  // Desempate por referencia: el orden de los viajes con el mismo margen no depende del orden de lectura.
  trips.sort((a, b) => b.summary.margin - a.summary.margin || a.reference.localeCompare(b.reference));
  const total = aggregateProfitability(trips.map((t) => t.summary));
  const toBill = Math.round(trips.reduce((sum, t) => sum + t.toBill * 100, 0)) / 100;
  // Por cliente y por conductor se agrupa por id (dos pueden llamarse igual).
  const byClient = disambiguate(
    groupBy(trips, (t) => ({ key: t.customerId, label: t.customerName || "Sin cliente" })),
    new Map(trips.map((t) => [t.customerId, t.customerCode])),
  );
  const byRoute = groupBy(trips, (t) => ({ key: t.route, label: t.route }));
  // Si dos filas comparten nombre se añade el código.
  const byDriver = disambiguate(
    groupBy(trips, (t) => ({ key: t.driverId || "—", label: t.driverName || "Sin conductor" })),
    new Map(trips.filter((t) => t.driverId).map((t) => [t.driverId, t.driverCode])),
  );
  // Vehículo y equipo: los códigos son únicos por empresa; se descuenta el mantenimiento completado de cada activo.
  // Los viajes sin remolque no forman fila en «equipo» (la mayoría no lleva).
  const byVehicle = withMaintenanceCost(
    groupBy(trips, (t) => ({ key: t.vehicleCode || "—", label: t.vehicleCode || "Sin vehículo" })),
    maintenanceCostByAsset(maintenanceLite, "VEHICULO"),
    vehicleCodes,
  );
  const byEquipment = withMaintenanceCost(
    groupBy(trips.filter((t) => t.equipmentCode), (t) => ({ key: t.equipmentCode, label: t.equipmentCode })),
    maintenanceCostByAsset(maintenanceLite, "EQUIPO"),
    equipmentCodes,
  );

  return { total, toBill, trips, byClient, byRoute, byDriver, byVehicle, byEquipment, truncated };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Líneas registradas (vigentes y anuladas), las más recientes primero (ADR-063). Siempre acotado por `tenantId`. */
export async function getFinancialLines(tenantId: string, options: { tripId?: string; skip: number; take: number }) {
  const db = getDb();
  // `tripId` viene de la URL: si no es un id válido se ignora el filtro.
  const where = { tenantId, ...(options.tripId && UUID.test(options.tripId) ? { tripId: options.tripId } : {}) };
  const [rows, total] = await Promise.all([
    db.tripFinancialEntry.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: options.skip,
      take: options.take,
      include: { trip: { select: { reference: true, billingMark: { select: { id: true } } } } },
    }),
    db.tripFinancialEntry.count({ where }),
  ]);
  const voiders = await db.user.findMany({
    where: { id: { in: rows.flatMap((row) => (row.voidedById ? [row.voidedById] : [])) } },
    select: { id: true, name: true },
  });
  const names = new Map(voiders.map((user) => [user.id, user.name]));
  const lines = rows.map((row) => ({
    id: row.id,
    reference: row.trip.reference,
    kind: row.kind,
    category: row.category,
    amount: Number(row.amount),
    notes: row.notes,
    automatic: row.fromRateCard,
    /** El viaje está facturado y la línea forma parte de lo cobrado: no se anula sin anular antes la marca. */
    lockedByMark: row.trip.billingMark !== null && isBillableIncome(row),
    createdAt: row.createdAt,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    voidedByName: row.voidedById ? (names.get(row.voidedById) ?? "Usuario eliminado") : null,
  }));
  return { lines, total };
}
