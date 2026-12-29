import type { TripStatus } from "@/generated/prisma";

/**
 * Pasos con los que la unidad sale: hacia el origen y, ya cargada, hacia el destino. PURO.
 * El reintento tras una entrega fallida no cuenta: la carga ya está en la calle y frenarlo la dejaría varada.
 */
export function isDepartureTransition(from: TripStatus, to: TripStatus): boolean {
  return to === "EN_ROUTE_TO_ORIGIN" || (from === "LOADING_OR_PICKUP" && to === "IN_TRANSIT");
}
