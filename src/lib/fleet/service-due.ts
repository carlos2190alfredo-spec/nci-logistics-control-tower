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
 * - Solo la FECHA dispara el aviso. No hay odómetro en vivo (solo el km anotado en cada orden), así que el
 *   «próximo servicio (km)» se muestra como dato, nunca como alarma.
 * - La fecha de próximo servicio es una fecha de calendario: se compara por días, con «hoy» en hora de Panamá
 *   (UTC-5 fijo, sin horario de verano).
 */

export const SERVICE_DUE_WINDOW_DAYS = 30;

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

export type ServiceDue = {
  assetType: MaintenanceAssetType;
  assetCode: string;
  state: ServiceDueState;
  /** Fecha de calendario del próximo servicio (medianoche UTC). */
  dueAt: Date;
  /** Días hasta la fecha: negativo si ya venció, 0 si es hoy. */
  daysLeft: number;
  /** Km anotado como próximo servicio, solo informativo. */
  dueKm: number | null;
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
    if (!anchor.nextServiceAt) continue;

    // Ya hecho: una preventiva/inspección completada después de la ancla cierra el aviso.
    const doneSince = completed.some((o) => o !== anchor && SERVICE_TYPES.has(o.type) && completionTime(o) > completionTime(anchor));
    if (doneSince) continue;

    // Ya planificado: una preventiva/inspección abierta, creada después de abrirse la orden ancla (puede haberse
    // planificado mientras la ancla seguía en progreso).
    const alreadyPlanned = list.some(
      (o) => (o.status === "PROGRAMADO" || o.status === "EN_PROGRESO") && SERVICE_TYPES.has(o.type) && o.createdAt.getTime() > anchor.createdAt.getTime(),
    );
    if (alreadyPlanned) continue;

    const daysLeft = utcDayNumber(anchor.nextServiceAt) - today;
    if (daysLeft > windowDays) continue;

    const readings = completed.map((o) => o.odometerKm).filter((km): km is number => km !== null);
    result.push({
      assetType: anchor.assetType,
      assetCode: anchor.assetCode,
      state: daysLeft < 0 ? "overdue" : "due_soon",
      dueAt: anchor.nextServiceAt,
      daysLeft,
      dueKm: anchor.nextServiceKm,
      lastKm: readings.length ? Math.max(...readings) : null,
    });
  }

  return result.sort((a, b) => a.daysLeft - b.daysLeft || assetKey(a).localeCompare(assetKey(b)));
}

export function serviceDueSummary(due: Pick<ServiceDue, "state" | "daysLeft">): string {
  if (due.state === "overdue") {
    const days = Math.abs(due.daysLeft);
    return days === 1 ? "Venció hace 1 día" : `Venció hace ${days} días`;
  }
  if (due.daysLeft === 0) return "Vence hoy";
  return due.daysLeft === 1 ? "Vence mañana" : `Vence en ${due.daysLeft} días`;
}
