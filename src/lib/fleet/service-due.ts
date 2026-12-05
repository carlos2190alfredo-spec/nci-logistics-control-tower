import { normalizeFleetCode } from "@/lib/fleet/asset-code";
import type { MaintenanceAssetType, MaintenanceStatus, MaintenanceType } from "@/generated/prisma";

/**
 * «Servicios por vencer» (Fase 4, ADR-045). PURO y determinista, sin IA ni escritura: a partir de las
 * órdenes de mantenimiento dice qué vehículos/equipos tienen un próximo servicio vencido o cercano.
 *
 * - El servicio pendiente de un activo lo marca su ÚLTIMA orden COMPLETADA que declaró «próximo servicio»
 *   (fecha y/o km). Una orden completada más reciente con próximo servicio reemplaza a la anterior.
 * - Si ya hay una orden abierta preventiva o de inspección creada después de abrirse esa orden, el servicio ya
 *   está planificado y no se avisa. Si una preventiva o inspección se COMPLETÓ después, el servicio se hizo y el
 *   aviso se cierra (tenga o no un nuevo «próximo servicio»; si lo tiene, esa orden pasa a ser la nueva ancla).
 * - El código del activo se compara sin distinguir mayúsculas ni espacios en los extremos.
 * - La FECHA dispara el aviso. Desde ADR-053 el KM también, pero solo en VEHÍCULOS con una lectura de odómetro
 *   registrada (`odometers`): sin lectura el km sigue siendo un dato informativo, nunca se inventa una alarma. Un
 *   equipo (remolque, chasis) no tiene odómetro: solo avisa por fecha. Avisa cuando falta `windowKm` o menos.
 * - La lectura del odómetro puede estar vieja: se informa su fecha (`odometerAt`) para que quien lea el aviso sepa
 *   que el km real puede ser mayor; nunca se extrapola.
 * - La fecha de próximo servicio es una fecha de calendario: se compara por días, con «hoy» en hora de Panamá
 *   (UTC-5 fijo, sin horario de verano).
 */

export const SERVICE_DUE_WINDOW_DAYS = 30;
/** Avisa «por vencer» por km cuando faltan estos km o menos (ADR-053). */
export const SERVICE_DUE_WINDOW_KM = 1000;

const DAY_MS = 86_400_000;
const PANAMA_OFFSET_MS = 5 * 3_600_000;

export type ServiceOrderLite = {
  assetType: MaintenanceAssetType;
  assetCode: string;
  type: MaintenanceType;
  status: MaintenanceStatus;
  createdAt: Date;
  completedAt: Date | null;
  odometerKm: number | null;
  nextServiceAt: Date | null;
  nextServiceKm: number | null;
};

export type ServiceDueState = "overdue" | "due_soon";

/** Qué disparó el aviso. */
export type ServiceDueReason = "date" | "km" | "both";

/** Lectura de odómetro de un vehículo, por código normalizado (ver `odometerKey`). */
export type OdometerReading = { km: number; at: Date | null };

/** Clave para buscar la lectura de un vehículo: código sin distinguir mayúsculas ni espacios. */
export function odometerKey(vehicleCode: string): string {
  return normalizeFleetCode(vehicleCode);
}

export type ServiceDue = {
  assetType: MaintenanceAssetType;
  assetCode: string;
  state: ServiceDueState;
  reason: ServiceDueReason;
  /** Fecha de calendario del próximo servicio (medianoche UTC); nulo si la orden solo declaró km. */
  dueAt: Date | null;
  /** Días hasta la fecha: negativo si ya venció, 0 si es hoy; nulo si no hay fecha. */
  daysLeft: number | null;
  /** Km anotado como próximo servicio. */
  dueKm: number | null;
  /** Km que faltan según la última lectura (negativo = ya se pasó); nulo si no hay lectura o no es un vehículo. */
  kmLeft: number | null;
  /** Última lectura del odómetro del vehículo y cuándo se tomó; nulo si no hay. */
  currentKm: number | null;
  odometerAt: Date | null;
  /** Último km anotado en una orden completada del activo, solo informativo. */
  lastKm: number | null;
};

function utcDayNumber(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

/** Número de día de «hoy» en Panamá, comparable con `utcDayNumber` de una fecha de calendario. */
function panamaTodayNumber(now: Date): number {
  return Math.floor((now.getTime() - PANAMA_OFFSET_MS) / DAY_MS);
}

function assetKey(order: Pick<ServiceOrderLite, "assetType" | "assetCode">): string {
  return `${order.assetType}:${normalizeFleetCode(order.assetCode)}`;
}

const SERVICE_TYPES: ReadonlySet<MaintenanceType> = new Set(["PREVENTIVO", "INSPECCION"]);

function completionTime(order: ServiceOrderLite): number {
  return (order.completedAt ?? order.createdAt).getTime();
}

export function computeServicesDue(
  orders: readonly ServiceOrderLite[],
  now: Date = new Date(),
  windowDays: number = SERVICE_DUE_WINDOW_DAYS,
  odometers: ReadonlyMap<string, OdometerReading> = new Map(),
  windowKm: number = SERVICE_DUE_WINDOW_KM,
): ServiceDue[] {
  const byAsset = new Map<string, ServiceOrderLite[]>();
  for (const order of orders) {
    const key = assetKey(order);
    const list = byAsset.get(key);
    if (list) list.push(order);
    else byAsset.set(key, [order]);
  }

  const today = panamaTodayNumber(now);
  const result: ServiceDue[] = [];

  for (const list of byAsset.values()) {
    const completed = list.filter((o) => o.status === "COMPLETADO");
    const anchors = completed.filter((o) => o.nextServiceAt !== null || o.nextServiceKm !== null);
    if (!anchors.length) continue;
    const anchor = anchors.reduce((latest, o) => (completionTime(o) > completionTime(latest) ? o : latest));
    // Solo los vehículos tienen odómetro; un equipo avisa únicamente por fecha.
    const reading = anchor.assetType === "VEHICULO" ? odometers.get(odometerKey(anchor.assetCode)) ?? null : null;
    const kmLeft = anchor.nextServiceKm !== null && reading ? anchor.nextServiceKm - reading.km : null;
    const dateTriggers = anchor.nextServiceAt !== null;
    if (!dateTriggers && kmLeft === null) continue;

    // Ya hecho: una preventiva/inspección completada después de la ancla cierra el aviso.
    const doneSince = completed.some((o) => o !== anchor && SERVICE_TYPES.has(o.type) && completionTime(o) > completionTime(anchor));
    if (doneSince) continue;

    // Ya planificado: una preventiva/inspección abierta, creada después de abrirse la orden ancla (puede haberse
    // planificado mientras la ancla seguía en progreso).
    const alreadyPlanned = list.some(
      (o) => (o.status === "PROGRAMADO" || o.status === "EN_PROGRESO") && SERVICE_TYPES.has(o.type) && o.createdAt.getTime() > anchor.createdAt.getTime(),
    );
    if (alreadyPlanned) continue;

    const daysLeft = anchor.nextServiceAt ? utcDayNumber(anchor.nextServiceAt) - today : null;
    const dateFires = daysLeft !== null && daysLeft <= windowDays;
    const kmFires = kmLeft !== null && kmLeft <= windowKm;
    if (!dateFires && !kmFires) continue;

    const overdue = (daysLeft !== null && daysLeft < 0) || (kmLeft !== null && kmLeft < 0);
    const readings = completed.map((o) => o.odometerKm).filter((km): km is number => km !== null);
    result.push({
      assetType: anchor.assetType,
      assetCode: anchor.assetCode,
      state: overdue ? "overdue" : "due_soon",
      reason: dateFires && kmFires ? "both" : dateFires ? "date" : "km",
      dueAt: anchor.nextServiceAt,
      daysLeft,
      dueKm: anchor.nextServiceKm,
      kmLeft,
      currentKm: reading ? reading.km : null,
      odometerAt: reading ? reading.at : null,
      lastKm: readings.length ? Math.max(...readings) : null,
    });
  }

  return result.sort(compareServicesDue);
}

const stateRank = (state: ServiceDueState) => (state === "overdue" ? 0 : 1);

/** Orden de urgencia: vencidos primero; luego la fecha más cercana y, a igualdad, el km que falta menos. */
type Comparable = Pick<ServiceDue, "assetType" | "assetCode" | "state" | "daysLeft"> & Partial<Pick<ServiceDue, "kmLeft" | "reason">>;

/**
 * Orden de urgencia: vencidos primero; luego la fecha más cercana y, a igualdad, el km que falta menos. Solo cuentan
 * los criterios que DISPARARON el aviso (`reason`): una fecha lejana de un servicio que avisa por km no debe
 * adelantarlo ni atrasarlo respecto a otro.
 */
export function compareServicesDue(a: Comparable, b: Comparable): number {
  const days = (x: Comparable) => (x.reason === "km" ? null : x.daysLeft);
  const km = (x: Comparable) => (x.reason === "date" ? null : x.kmLeft ?? null);
  const inf = (n: number | null) => (n === null ? Number.POSITIVE_INFINITY : n);
  const byDays = inf(days(a)) - inf(days(b));
  const byKm = inf(km(a)) - inf(km(b));
  return stateRank(a.state) - stateRank(b.state) || (Number.isNaN(byDays) ? 0 : byDays) || (Number.isNaN(byKm) ? 0 : byKm) || assetKey(a).localeCompare(assetKey(b));
}

const kmFormat = (km: number) => Math.abs(km).toLocaleString("es-PA");

export function serviceDueSummary(due: Pick<ServiceDue, "state" | "daysLeft"> & Partial<Pick<ServiceDue, "kmLeft">>): string {
  const parts: string[] = [];
  const days = due.daysLeft;
  if (days !== null) {
    if (days < 0) parts.push(days === -1 ? "Venció hace 1 día" : `Venció hace ${Math.abs(days)} días`);
    else if (days === 0) parts.push("Vence hoy");
    else if (days <= SERVICE_DUE_WINDOW_DAYS) parts.push(days === 1 ? "Vence mañana" : `Vence en ${days} días`);
  }
  const km = due.kmLeft ?? null;
  if (km !== null) {
    if (km < 0) parts.push(`pasó ${kmFormat(km)} km del servicio`);
    else if (km <= SERVICE_DUE_WINDOW_KM) parts.push(km === 0 ? "toca por km hoy" : `faltan ${kmFormat(km)} km`);
  }
  if (!parts.length) return due.state === "overdue" ? "Vencido" : "Por vencer";
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
