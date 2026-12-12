/**
 * Los dos relojes de un contenedor (D4, ADR-064). PURO.
 * - Demora (demurrage): desde que está disponible en terminal hasta el gate-out.
 * - Detención (detention): desde el gate-out hasta la devolución del vacío.
 * Cada uno con sus propios días libres; `freeDays` es el valor de los contenedores anteriores y vale para ambos.
 */
import { computeFreeTime, type FreeTimeResult } from "@/lib/containers/free-time";

export type ContainerClockInput = {
  status: string;
  availableAt: Date | null;
  gateOutAt: Date | null;
  emptyReturnedAt: Date | null;
  freeDays: number | null;
  demurrageFreeDays: number | null;
  detentionFreeDays: number | null;
};

export type ContainerClock = {
  freeDays: number | null;
  startAt: Date | null;
  endAt: Date | null;
  /** null si falta la fecha de inicio o los días libres, o si la operación está cancelada. */
  result: FreeTimeResult | null;
};

export type ContainerClocks = {
  demurrage: ContainerClock;
  detention: ContainerClock;
  /** El reloj que hay que mirar: el que está corriendo, o el último cerrado. */
  current: ContainerClock | null;
};

export function containerClocks(container: ContainerClockInput, now: Date): ContainerClocks {
  const clock = (startAt: Date | null, endAt: Date | null, freeDays: number | null): ContainerClock => ({
    freeDays,
    startAt,
    endAt,
    result:
      container.status !== "CANCELADO" && startAt && freeDays != null
        ? computeFreeTime({ startAt, endAt, freeDays, now })
        : null,
  });
  const demurrage = clock(container.availableAt, container.gateOutAt, container.demurrageFreeDays ?? container.freeDays);
  const detention = clock(container.gateOutAt, container.emptyReturnedAt, container.detentionFreeDays ?? container.freeDays);
  const current = detention.result ? detention : demurrage.result ? demurrage : null;
  return { demurrage, detention, current };
}

export type ChargeTimeInput = {
  type: string;
  startAt: Date | null;
  endAt: Date | null;
  freeDays: number;
  ratePerDay: number | null;
};

/**
 * Días y monto de un cargo. Demora y detención toman las fechas de su reloj cuando el cargo no trae las propias; los
 * demás tipos solo usan las del cargo. null si no hay fecha de inicio.
 */
export function chargeTime(charge: ChargeTimeInput, container: ContainerClockInput, now: Date): FreeTimeResult | null {
  const clock =
    charge.type === "DEMURRAGE"
      ? { startAt: container.availableAt, endAt: container.gateOutAt }
      : charge.type === "DETENTION"
        ? { startAt: container.gateOutAt, endAt: container.emptyReturnedAt }
        : { startAt: null, endAt: null };
  const startAt = charge.startAt ?? clock.startAt;
  if (!startAt) return null;
  return computeFreeTime({ startAt, endAt: charge.endAt ?? clock.endAt, freeDays: charge.freeDays, ratePerDay: charge.ratePerDay, now });
}
