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
};

export type GroupProfitability = {
  key: string;
  label: string;
  count: number;
  summary: ProfitabilitySummary;
};

export type TenantProfitability = {
  total: ProfitabilitySummary;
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

/**
 * Rentabilidad del tenant: agrega las líneas financieras por viaje y calcula
 * total, por cliente y por ruta, de forma determinista (montos del tenant).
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
  const lineInclude = {
    trip: {
      select: {
        reference: true,
        origin: true,
        destination: true,
        customerAccountId: true,
        customerAccount: { select: { name: true, code: true } },
        driverId: true,
        driver: { select: { name: true, code: true } },
        vehicle: { select: { code: true } },
        equipment: { select: { code: true } },
      },
    },
  } as const;
  // Lectura por páginas «id mayor que el último» (no un cursor: sobrevive a que la fila desaparezca) hasta `maxLines`;
  // se pide una línea de más para saber si hubo recorte sin adivinar. Sin instantánea entre páginas: líneas que se
  // inserten durante la lectura pueden quedar fuera de esa consulta. Siempre acotado por `tenantId`.
  const entries: Awaited<ReturnType<typeof readPage>> = [];
  async function readPage(take: number, afterId: string | null) {
    return getDb().tripFinancialEntry.findMany({
      where: { tenantId, voidedAt: null, ...(range ? { trip: { scheduledAt: range } } : {}), ...(afterId ? { id: { gt: afterId } } : {}) },
      orderBy: { id: "asc" },
      take,
      include: lineInclude,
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

  const byTrip = new Map<
    string,
    {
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
      lines: typeof entries;
    }
  >();
  for (const e of entries) {
    const cur = byTrip.get(e.tripId) ?? {
      reference: e.trip.reference,
      customerId: e.trip.customerAccountId,
      customerCode: e.trip.customerAccount?.code ?? "",
      customerName: e.trip.customerAccount?.name ?? "",
      route: `${e.trip.origin} → ${e.trip.destination}`,
      driverId: e.trip.driverId ?? "",
      driverName: e.trip.driver?.name ?? "",
      driverCode: e.trip.driver?.code ?? "",
      vehicleCode: e.trip.vehicle?.code ?? "",
      equipmentCode: e.trip.equipment?.code ?? "",
      lines: [] as typeof entries,
    };
    cur.lines.push(e);
    byTrip.set(e.tripId, cur);
  }

  const trips: TripProfitability[] = [];
  for (const [tripId, data] of byTrip) {
    const summary = summarizeProfitability(
      data.lines.map((l) => ({
        kind: l.kind,
        category: l.category,
        amount: Number(l.amount),
        billable: l.billable,
      })),
    );
    trips.push({
      tripId,
      reference: data.reference,
      customerId: data.customerId,
      customerCode: data.customerCode,
      customerName: data.customerName,
      route: data.route,
      driverId: data.driverId,
      driverName: data.driverName,
      driverCode: data.driverCode,
      vehicleCode: data.vehicleCode,
      equipmentCode: data.equipmentCode,
      summary,
    });
  }

  // Desempate por referencia: el orden de los viajes con el mismo margen no depende del orden de lectura.
  trips.sort((a, b) => b.summary.margin - a.summary.margin || a.reference.localeCompare(b.reference));
  const total = aggregateProfitability(trips.map((t) => t.summary));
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

  return { total, trips, byClient, byRoute, byDriver, byVehicle, byEquipment, truncated };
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
      include: { trip: { select: { reference: true } } },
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
    createdAt: row.createdAt,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    voidedByName: row.voidedById ? (names.get(row.voidedById) ?? "Usuario eliminado") : null,
  }));
  return { lines, total };
}
