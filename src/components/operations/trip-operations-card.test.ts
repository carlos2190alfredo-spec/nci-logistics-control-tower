import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TenantRole, TripStatus } from "@/generated/prisma";
import { GenericOfflineProvider } from "@/components/offline/generic-offline-provider";
import { TripOperationsCard, type OperationsTrip } from "@/components/operations/trip-operations-card";
import { RequestCard } from "@/components/tenant/request-card";

/**
 * AUTZ-07: qué formularios ofrece la tarjeta del viaje a cada rol.
 * O propietario, A administrador, M operaciones, D despacho, S seguridad (los que abren «Viajes activos»).
 */
const ROLES: Record<string, TenantRole> = {
  O: "TENANT_OWNER",
  A: "TENANT_ADMIN",
  M: "OPERATIONS_MANAGER",
  D: "DISPATCHER",
  S: "SAFETY_MANAGER",
};

function trip(status: TripStatus): OperationsTrip {
  const submitted = status === "EVIDENCE_SUBMITTED";
  return {
    id: "7a000000-0000-4000-8000-000000000001",
    reference: "ACME-TR-0001",
    status,
    origin: "Origen",
    destination: "Destino",
    scheduledAt: new Date("2026-12-26T13:00:00Z"),
    eta: null,
    driver: null,
    vehicle: null,
    equipment: null,
    driverId: null,
    vehicleId: null,
    equipmentId: null,
    customerAccount: { name: "Cliente" },
    serviceType: { name: "Carga", code: "C", requiresEquipment: false },
    serviceRequest: null,
    proof: submitted
      ? { id: "p1", status: "SUBMITTED", receiverName: "Ana", observation: null, signatureSvg: "data:image/png;base64,AA==" }
      : null,
    documents: submitted ? [{ id: "d1", proofId: "p1", objectKey: "k", status: "AVAILABLE", filename: "foto.jpg", mimeType: "image/jpeg", createdAt: new Date(), uploadedById: null }] : [],
    fileAttachments: submitted
      ? [{ id: "f1", filename: "foto.jpg", status: "AVAILABLE", proofId: "p1", objectKey: "k", mimeType: "image/jpeg", rejectedAt: null }]
      : [],
    events: [],
    assignments: [],
    stops: [{ id: "s1" }, { id: "s2" }],
    routeEstimates: [],
    driverRecommendations: [],
  } as unknown as OperationsTrip;
}

function offered(status: TripStatus, text: string) {
  return Object.keys(ROLES)
    .filter((code) =>
      renderToStaticMarkup(
        createElement(
          GenericOfflineProvider,
          { owner: { userId: "u1", tenantId: "t1" } } as never,
          createElement(TripOperationsCard, { trip: trip(status), tenantSlug: "acme", role: ROLES[code]!, vehicles: [], equipment: [], drivers: [] }),
        ),
      ).includes(text),
    )
    .join("");
}

describe("tarjeta del viaje por rol", () => {
  it.each<[TripStatus, string, string]>([
    ["SCHEDULED", ">Asignar<", "OAMD"],
    ["SCHEDULED", "Calcular estimación", "OAMD"],
    ["SCHEDULED", "Generar recomendación", "OAMD"],
    ["SCHEDULED", "Guardar hora de llegada", "OMD"],
    ["SCHEDULED", "Guardar la fecha nueva", "OAMD"],
    ["CONFIRMED", "Guardar la fecha nueva", "OAMD"],
    ["ASSIGNED", "Guardar la fecha nueva", "OAMD"],
    ["IN_TRANSIT", "Guardar el cambio", "OAMD"],
    ["SCHEDULED", "Cancelar o registrar excepción", "OAMD"],
    ["SCHEDULED", "Registrar incidencia", "OAMDS"],
    ["EVIDENCE_SUBMITTED", "Aprobar evidencia y generar POD", "OAM"],
    ["EVIDENCE_SUBMITTED", "Rechazar evidencia", "OAM"],
    ["EVIDENCE_SUBMITTED", "Ver foto", "OAM"],
  ])("%s: «%s» → %s", (status, text, expected) => {
    expect(offered(status, text)).toBe(expected);
  });
});

describe("tarjeta de la solicitud por rol", () => {
  const request = {
    id: "5a000000-0000-4000-8000-000000000001",
    reference: "ACME-SOL-0001",
    status: "REQUESTED",
    origin: "Origen",
    destination: "Destino",
    requestedDate: new Date("2026-12-26T13:00:00Z"),
    priority: "NORMAL",
    statusReason: null,
    customerNotes: null,
    customerAccount: { name: "Cliente" },
    serviceType: { name: "Carga" },
  } as unknown as Parameters<typeof RequestCard>[0]["request"];

  it.each(["Confirmar y convertir", "Pedir información o rechazar"])("«%s» → OMD", (text) => {
    const offeredTo = Object.keys(ROLES).filter((code) =>
      renderToStaticMarkup(createElement(RequestCard, { request, tenantSlug: "acme", role: ROLES[code]! })).includes(text),
    );
    expect(offeredTo.join("")).toBe("OMD");
  });
});
