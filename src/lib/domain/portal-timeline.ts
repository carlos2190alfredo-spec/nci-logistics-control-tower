/**
 * Línea de tiempo que ve el cliente en su portal: el estado de cada paso, nunca las notas del evento (las escriben
 * operaciones y el conductor). PURO.
 */
import type { TripStatus } from "@/generated/prisma";
import { isRescheduleEvent } from "@/lib/domain/reschedule";
import { customerVisibleStatus } from "@/lib/domain/state-machine";

type TimelineEvent = { id: string; fromStatus: TripStatus | null; toStatus: TripStatus; note: string | null; createdAt: Date };

export type PortalTimelineStep = { id: string; title: string; toStatus: TripStatus; createdAt: Date };

/**
 * `events` del más reciente al más antiguo. La reprogramación conserva su texto, que lo escribe el sistema y trae la
 * fecha nueva. Varios pasos internos que el cliente ve igual quedan en uno, con la fecha en que empezó.
 */
export function portalTimeline(events: readonly TimelineEvent[]): PortalTimelineStep[] {
  const steps: PortalTimelineStep[] = [];
  for (const event of events) {
    const title = isRescheduleEvent(event) ? event.note! : customerVisibleStatus[event.toStatus];
    const step = { id: event.id, title, toStatus: event.toStatus, createdAt: event.createdAt };
    if (steps.at(-1)?.title === title) steps[steps.length - 1] = step;
    else steps.push(step);
  }
  return steps;
}
