import type { Prisma } from "@/generated/prisma";
import { escapeLikePattern } from "@/lib/server/like";

/**
 * Listas del portal del cliente y su búsqueda (ADR-080). La empresa y la cuenta de cliente salen de la membresía
 * verificada en el servidor (`requireCustomerMembership`), nunca del navegador, que solo aporta el texto. La búsqueda
 * solo mira campos que el portal ya muestra o que el propio cliente escribió: nada de notas internas, descripciones
 * de incidencias ni documentos o incidencias no visibles.
 */
export type PortalScope = { tenantId: string; customerAccountId: string };

/**
 * Avisos que el cliente puede leer: los de canal PORTAL dirigidos a él («customer» o el nombre de su cuenta). Los de
 * operaciones y los de asignación al conductor usan el mismo canal y no se muestran.
 */
export function portalNoticeFilter(scope: PortalScope, customerName: string): Prisma.NotificationDeliveryWhereInput {
  return {
    tenantId: scope.tenantId,
    customerAccountId: scope.customerAccountId,
    channel: "PORTAL",
    recipient: { in: ["customer", customerName] },
    // Un conductor con el mismo nombre que la cuenta no debe colar el aviso interno de asignación.
    NOT: { subject: { startsWith: "Viaje asignado " } },
  };
}

export function portalListFilters(scope: PortalScope, query: string | null) {
  const own = { tenantId: scope.tenantId, customerAccountId: scope.customerAccountId };
  const text = query ? escapeLikePattern(query) : null;
  const contains = { contains: text ?? "", mode: "insensitive" as const };
  /** Número de contenedor y booking que el cliente escribió en su solicitud. */
  const cargo: Prisma.ServiceRequestWhereInput[] = [
    { cargoDetails: { path: ["container", "number"], string_contains: text ?? "", mode: "insensitive" } },
    { cargoDetails: { path: ["container", "bookingReference"], string_contains: text ?? "", mode: "insensitive" } },
  ];
  const tripReference = { trip: { is: { ...own, reference: contains } } };

  // Las solicitudes que registra operaciones (ya convertidas en viaje) salen en "Servicios": no deben desplazar de
  // esta lista las que el cliente tiene que atender (p. ej. "información requerida").
  const requests: Prisma.ServiceRequestWhereInput = {
    ...own,
    NOT: { status: "CONVERTED", source: { not: "PORTAL" } },
    ...(text && { OR: [{ reference: contains }, { origin: contains }, { destination: contains }, ...cargo] }),
  };
  const trips: Prisma.TripWhereInput = {
    ...own,
    ...(text && {
      OR: [{ reference: contains }, { origin: contains }, { destination: contains }, { serviceRequest: { is: { ...own, OR: cargo } } }],
    }),
  };
  const incidents: Prisma.IncidentWhereInput = {
    ...own,
    visibleToCustomer: true,
    ...(text && { OR: [{ category: contains }, { customerMessage: contains }, tripReference] }),
  };
  const documents: Prisma.DocumentWhereInput = {
    ...own,
    visibility: "CUSTOMER_VISIBLE",
    ...(text && { OR: [{ filename: contains }, tripReference] }),
  };
  return { requests, trips, incidents, documents };
}
