/**
 * Filtros de viajes para Historial y descargas. PURO: sin base de datos.
 *
 * Todo viene de la URL, así que nada se confía: un valor que no se entiende se ignora y deja un aviso en `error`
 * (la pantalla lo enseña; la descarga lo rechaza en lugar de entregar más de lo pedido). El periodo acota la fecha
 * programada con días de Panamá, igual que Rentabilidad (ADR-047). La empresa nunca sale de aquí.
 */
import type { Prisma, TripStatus } from "@/generated/prisma";
import { periodInputFrom, periodSearchParams, resolvePeriod, type ResolvedPeriod } from "@/lib/finance/period";
import { isUuid } from "@/lib/ids";
import { escapeLikePattern } from "@/lib/server/like";
import { tripStatusLabel } from "@/lib/ui/status";

export const HISTORY_STATUSES: TripStatus[] = ["CLOSED", "CANCELLED"];
const SEARCH_MAX = 200;

export type TripFilters = {
  period: ResolvedPeriod;
  customerId: string | null;
  driverId: string | null;
  vehicleId: string | null;
  equipmentId: string | null;
  status: TripStatus | null;
  search: string;
  /** Primer dato de la URL que no se pudo usar. */
  error?: string;
};

type Params = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

/** El periodo de un formulario con «Periodo», «Desde» y «Hasta»: quien escribe fechas y deja «Todo» quiere ese rango. */
export function requestedPeriod(params: Params, now?: Date): ResolvedPeriod {
  const input = periodInputFrom(params);
  const dated = (first(params.desde) || first(params.hasta)) && (first(params.periodo) === "" || first(params.periodo) === "todo");
  return resolvePeriod(dated ? { ...input, periodo: "personalizado" } : input, now);
}

/** `history`: solo se admiten los estados de un viaje terminado. */
export function parseTripFilters(params: Params, options: { history: boolean; now?: Date }): TripFilters {
  let error: string | undefined;
  const fail = (message: string) => {
    error ??= message;
    return null;
  };
  const id = (raw: string, what: string) => (raw === "" ? null : isUuid(raw) ? raw : fail(`No se reconoce ${what} elegido.`));

  const period = requestedPeriod(params, options.now);
  if (period.error) fail(period.error);

  const unit = first(params.unidad);
  let vehicleId: string | null = null;
  let equipmentId: string | null = null;
  if (unit) {
    const match = /^([ve])-(.+)$/.exec(unit);
    if (match && isUuid(match[2]!)) {
      if (match[1] === "v") vehicleId = match[2]!;
      else equipmentId = match[2]!;
    } else fail("No se reconoce la unidad elegida.");
  }

  const rawStatus = first(params.estado);
  let status: TripStatus | null = null;
  if (rawStatus) {
    const known = Object.hasOwn(tripStatusLabel, rawStatus) && (!options.history || HISTORY_STATUSES.includes(rawStatus as TripStatus));
    if (known) status = rawStatus as TripStatus;
    else fail("No se reconoce el estado elegido.");
  }

  return {
    period,
    customerId: id(first(params.cliente), "el cliente"),
    driverId: id(first(params.conductor), "el conductor"),
    vehicleId,
    equipmentId,
    status,
    search: first(params.q).slice(0, SEARCH_MAX),
    ...(error ? { error } : {}),
  };
}

/** Los mismos filtros como parámetros de URL: para la paginación y para descargar justo lo que se ve. */
export function tripFilterParams(filters: TripFilters): Record<string, string> {
  return {
    ...(filters.search ? { q: filters.search } : {}),
    ...periodSearchParams(filters.period),
    ...(filters.customerId ? { cliente: filters.customerId } : {}),
    ...(filters.driverId ? { conductor: filters.driverId } : {}),
    ...(filters.vehicleId ? { unidad: `v-${filters.vehicleId}` } : {}),
    ...(filters.equipmentId ? { unidad: `e-${filters.equipmentId}` } : {}),
    ...(filters.status ? { estado: filters.status } : {}),
  };
}

/** `where` de Prisma, siempre acotado a la empresa que se pasa (la verificada en el servidor). */
export function tripFilterWhere(tenantId: string, filters: TripFilters, options: { history: boolean }): Prisma.TripWhereInput {
  const { period } = filters;
  return {
    tenantId,
    ...(filters.status ? { status: filters.status } : options.history ? { status: { in: HISTORY_STATUSES } } : {}),
    ...(filters.customerId ? { customerAccountId: filters.customerId } : {}),
    ...(filters.driverId ? { driverId: filters.driverId } : {}),
    ...(filters.vehicleId ? { vehicleId: filters.vehicleId } : {}),
    ...(filters.equipmentId ? { equipmentId: filters.equipmentId } : {}),
    ...(period.from || period.toExclusive
      ? { scheduledAt: { ...(period.from ? { gte: period.from } : {}), ...(period.toExclusive ? { lt: period.toExclusive } : {}) } }
      : {}),
    ...(filters.search ? { reference: { contains: escapeLikePattern(filters.search), mode: "insensitive" as const } } : {}),
  };
}
