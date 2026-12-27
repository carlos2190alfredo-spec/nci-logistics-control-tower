/**
 * Corregir los datos de un viaje (origen, destino, cliente, tipo de servicio). PURO: sin base de datos.
 * No cambia el estado, el conductor ni la unidad.
 */
import type { TripStatus } from "@/generated/prisma";

/** Solo antes de salir al origen. Una entrega fallida ya salió: no entra. */
export const CORRECTABLE_TRIP_STATUSES: readonly TripStatus[] = [
  "REQUESTED",
  "UNDER_REVIEW",
  "INFORMATION_REQUIRED",
  "CONFIRMED",
  "SCHEDULED",
  "ASSIGNED",
  "DRIVER_CONFIRMED",
];

export const CORRECTION_NOTE_PREFIX = "Datos del viaje corregidos";

/** El evento de una corrección no cambia el estado del viaje: no es un hito nuevo. */
export function isCorrectionEvent(event: { fromStatus?: TripStatus | null; toStatus: TripStatus; note?: string | null }) {
  return event.fromStatus === event.toStatus && event.note?.startsWith(CORRECTION_NOTE_PREFIX) === true;
}
