/** Lo guardado en una solicitud, como valores del formulario del portal (para seguir un borrador). PURO. */
import { toTenantLocalInput } from "@/lib/datetime";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
const text = (value: unknown) => (typeof value === "string" ? value : undefined);

export function portalRequestValues(request: {
  serviceTypeId: string;
  origin: string;
  destination: string;
  requestedDate: Date;
  priority: string;
  customerNotes: string | null;
  cargoDetails: unknown;
}) {
  const contact = record(record(request.cargoDetails).contact);
  const container = record(record(request.cargoDetails).container);
  return {
    serviceTypeId: request.serviceTypeId,
    origin: request.origin,
    destination: request.destination,
    requestedDate: toTenantLocalInput(request.requestedDate),
    priority: request.priority,
    containerNumber: text(container.number),
    containerSize: text(container.size),
    containerType: text(container.type),
    shippingLine: text(container.shippingLine),
    terminal: text(container.terminal),
    sealNumber: text(container.sealNumber),
    loadStatus: text(container.loadStatus),
    emptyReturnRequired: typeof container.emptyReturnRequired === "boolean" ? (container.emptyReturnRequired ? "YES" : "NO") : undefined,
    bookingReference: text(container.bookingReference),
    contactName: text(contact.name),
    contactPhone: text(contact.phone),
    customerNotes: request.customerNotes ?? undefined,
  };
}
