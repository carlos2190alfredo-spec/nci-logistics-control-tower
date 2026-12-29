/**
 * Qué contenedor, sello, booking y carga peligrosa ve el conductor. PURO, y sin «use client»: lo llama el servidor.
 * Manda el expediente del contenedor enlazado al viaje; lo que la solicitud trae escrito se usa si no hay expediente,
 * o para rellenar lo que le falte cuando solo hay uno.
 */
import type { HazmatClass } from "@/generated/prisma";
import { summarizeCargo } from "@/lib/domain/cargo-summary";
import { hazmatClassLabel } from "@/lib/ui/hazmat";

export type ContainerData = { containerNumber: string | null; sealNumber: string | null; booking: string | null };
export type DriverContainer = { number: string | null; seal: string | null; booking: string | null };

function requestContainer(cargoDetails: unknown): DriverContainer {
  const container =
    cargoDetails && typeof cargoDetails === "object" ? (cargoDetails as { container?: unknown }).container : null;
  const value = container && typeof container === "object" ? (container as Record<string, unknown>) : {};
  const text = (raw: unknown) => (typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 60) : null);
  return { number: text(value.number), seal: text(value.sealNumber), booking: summarizeCargo(cargoDetails)?.booking ?? null };
}

export function driverContainers(records: ContainerData[], cargoDetails: unknown): DriverContainer[] {
  const written = requestContainer(cargoDetails);
  if (records.length === 0) {
    return written.number || written.seal || written.booking ? [written] : [];
  }
  const own = records.map((record) => ({ number: record.containerNumber, seal: record.sealNumber, booking: record.booking }));
  if (own.length > 1) return own;
  const [only] = own;
  // Otro número distinto del de la solicitud es otro contenedor: no se le pegan su sello ni su booking.
  const same = !only.number || !written.number || only.number.toUpperCase() === written.number.toUpperCase();
  if (!same) return own;
  return [{ number: only.number ?? written.number, seal: only.seal ?? written.seal, booking: only.booking ?? written.booking }];
}

/** Lo de la carga peligrosa que el conductor necesita en carretera aunque no haya señal. */
export type DriverViewHazmat = {
  reference: string;
  product: string;
  unNumber: string | null;
  hazardClass: string;
  contacts: string | null;
  route: string | null;
  schedule: string | null;
};

/** Las órdenes de carga peligrosa tal como se guardan para verlas sin señal (mismos campos que la tarjeta). */
export function driverViewHazmat(
  orders: ReadonlyArray<{
    reference: string;
    productName: string;
    unNumber: string | null;
    hazardClass: HazmatClass;
    emergencyContacts: string | null;
    authorizedRoute: string | null;
    authorizedSchedule: string | null;
  }>,
): DriverViewHazmat[] {
  return orders.map((order) => ({
    reference: order.reference,
    product: order.productName,
    unNumber: order.unNumber,
    hazardClass: hazmatClassLabel[order.hazardClass],
    contacts: order.emergencyContacts,
    route: order.authorizedRoute,
    schedule: order.authorizedSchedule,
  }));
}
