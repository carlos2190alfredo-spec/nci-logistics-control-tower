import type { ComplianceDocStatus } from "@/generated/prisma";
import { daysFromTo, eventDay, tenantLocalDate } from "@/lib/datetime";

/**
 * Panama Logistics Compliance Layer — cómputo determinista de vencimiento.
 *
 * Este módulo es PURO: no toca la base de datos ni la IA. La elegibilidad y
 * el estado de un documento se derivan exclusivamente de fechas verificadas y
 * ventanas de alerta configurables. La IA nunca decide esto.
 */

export type DerivedExpiry =
  | "SIN_VENCIMIENTO"
  | "VIGENTE"
  | "PROXIMO_A_VENCER"
  | "VENCIDO";

export type ExpiryResult = {
  derived: DerivedExpiry;
  /** Días hasta el vencimiento (negativo si ya venció). null si no aplica. */
  daysUntilExpiry: number | null;
  /**
   * Umbral de alerta cruzado más cercano (p.ej. 30), si `daysUntilExpiry`
   * cayó dentro de alguna ventana de `alertDaysBefore`. null si ninguno.
   */
  crossedThreshold: number | null;
};

/** Días de calendario de Panamá que faltan desde `now` hasta el día de `target` (0 = hoy). */
export function daysBetween(now: Date, target: Date): number {
  return daysFromTo(tenantLocalDate(now), eventDay(target));
}

/**
 * Calcula el estado de vencimiento derivado de un documento.
 * - Sin `expiresAt` → SIN_VENCIMIENTO.
 * - El día de vencimiento (hora de Panamá) todavía vale; desde el día siguiente → VENCIDO.
 * - `daysUntilExpiry` dentro de la mayor ventana de alerta → PROXIMO_A_VENCER.
 * - En otro caso → VIGENTE.
 */
export function computeExpiry(input: {
  expiresAt: Date | null | undefined;
  alertDaysBefore?: number[];
  now: Date;
}): ExpiryResult {
  const { expiresAt, now } = input;
  const alerts = (input.alertDaysBefore ?? []).filter((n) => Number.isFinite(n) && n >= 0);

  if (!expiresAt) {
    return { derived: "SIN_VENCIMIENTO", daysUntilExpiry: null, crossedThreshold: null };
  }

  const days = daysBetween(now, expiresAt);

  if (days < 0) {
    return { derived: "VENCIDO", daysUntilExpiry: days, crossedThreshold: null };
  }

  // Umbrales cruzados: aquellos >= days (ya estamos dentro de esa ventana).
  const crossed = alerts.filter((threshold) => days <= threshold);
  const crossedThreshold = crossed.length > 0 ? Math.min(...crossed) : null;

  if (crossedThreshold !== null) {
    return { derived: "PROXIMO_A_VENCER", daysUntilExpiry: days, crossedThreshold };
  }

  return { derived: "VIGENTE", daysUntilExpiry: days, crossedThreshold: null };
}

/** Los avisos con los que nace un documento; son los mismos que el valor por defecto de la base. */
export const DEFAULT_ALERT_DAYS = [120, 90, 60, 30, 15, 7, 3];

/**
 * «30, 15, 7» → `[30, 15, 7]`, sin repetidos y de mayor a menor. Vacío: los avisos por defecto. `null` si hay algo que
 * no sea un número de días (0 a 3650) o más de 12.
 */
export function parseAlertDays(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (parts.length === 0) return [...DEFAULT_ALERT_DAYS];
  if (!parts.every((part) => /^\d{1,4}$/.test(part) && Number(part) <= 3650)) return null;
  const days = [...new Set(parts.map(Number))].sort((a, b) => b - a);
  return days.length <= 12 ? days : null;
}

/**
 * Estados terminales fijados manualmente que tienen prioridad sobre la
 * derivación por fechas (un documento rechazado sigue rechazado aunque su
 * fecha aún sea válida).
 */
const MANUAL_OVERRIDES: ReadonlySet<ComplianceDocStatus> = new Set([
  "PENDIENTE",
  "EN_REVISION",
  "RECHAZADO",
  "SUSPENDIDO",
  "REEMPLAZADO",
  "NO_APLICABLE",
]);

/**
 * Reconcilia el estado guardado con el derivado por fechas.
 * Un documento sin verificar (PENDIENTE, EN_REVISION) cuya fecha ya pasó es VENCIDO (ADR-064).
 * Si el estado manual es un override terminal, se respeta. Si es un estado
 * "vigente/vencido/proximo" (o desconocido), la derivación por fechas manda.
 */
export function reconcileStatus(
  manual: ComplianceDocStatus,
  derived: DerivedExpiry,
): ComplianceDocStatus {
  if (derived === "VENCIDO" && (manual === "PENDIENTE" || manual === "EN_REVISION")) return "VENCIDO";
  if (MANUAL_OVERRIDES.has(manual)) return manual;
  switch (derived) {
    case "VENCIDO":
      return "VENCIDO";
    case "PROXIMO_A_VENCER":
      return "PROXIMO_A_VENCER";
    case "VIGENTE":
    case "SIN_VENCIMIENTO":
      return "VIGENTE";
  }
}

/**
 * Tipos de documento que el despacho puede comprobar (ADR-087): la empresa, el cliente y el contenedor del viaje, y el
 * conductor, el vehículo y el equipo asignados. En los demás «Bloquea el despacho» no tendría efecto y no se ofrece.
 */
export const DISPATCH_BLOCKING_TYPES = ["TENANT", "CLIENTE", "CONTENEDOR", "CONDUCTOR", "VEHICULO", "EQUIPO"] as const;

export function canBlockDispatch(entityType: string): boolean {
  return (DISPATCH_BLOCKING_TYPES as readonly string[]).includes(entityType);
}

/** ¿Este documento debe bloquear el despacho ahora mismo? */
export function documentBlocksNow(input: {
  blocksDispatch: boolean;
  status: ComplianceDocStatus;
  entityType?: string;
}): boolean {
  if (!input.blocksDispatch) return false;
  if (input.entityType !== undefined && !canBlockDispatch(input.entityType)) return false;
  return input.status === "VENCIDO" || input.status === "SUSPENDIDO" || input.status === "RECHAZADO";
}
