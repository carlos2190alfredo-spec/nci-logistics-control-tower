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
    stops: [
      { id: "s1", type: "PICKUP", label: null, addressText: "Muelle 1", latitude: 9.3, longitude: -79.9 },
      { id: "s2", type: "DELIVERY", label: null, addressText: "Bodega 2", latitude: 8.9, longitude: -79.5 },
    ],
    routeEstimates: [],
    driverRecommendations: [],
  } as unknown as OperationsTrip;
}

function render(value: OperationsTrip, role: TenantRole, props: { isDemo?: boolean; canCalculateRoute?: boolean } = { canCalculateRoute: true }) {
  return renderToStaticMarkup(
    createElement(
      GenericOfflineProvider,
      { owner: { userId: "u1", tenantId: "t1" } } as never,
      createElement(TripOperationsCard, { trip: value, tenantSlug: "acme", role, vehicles: [], equipment: [], drivers: [], ...props }),
    ),
  );
}

function offered(status: TripStatus, text: string) {
  return Object.keys(ROLES)
    .filter((code) => render(trip(status), ROLES[code]!).includes(text))
    .join("");
}

describe("asignación", () => {
  const drivers = [
    { id: "d-activo", code: "C-1", name: "Activo", status: "AVAILABLE" },
    { id: "d-baja", code: "C-2", name: "Dado de baja", status: "INACTIVE" },
  ];
  const html = (value: OperationsTrip) =>
    renderToStaticMarkup(
      createElement(
        GenericOfflineProvider,
        { owner: { userId: "u1", tenantId: "t1" } } as never,
        createElement(TripOperationsCard, { trip: value, tenantSlug: "acme", role: "TENANT_ADMIN", vehicles: [], equipment: [], drivers }),
      ),
    );

  it("un conductor inactivo no se ofrece; si era el del viaje, se pide elegir", () => {
    const offeredToNewTrip = html(trip("SCHEDULED"));
    expect(offeredToNewTrip).toContain("Activo");
    expect(offeredToNewTrip).not.toContain("Dado de baja");
    expect(html({ ...trip("ASSIGNED"), driverId: "d-baja" })).toContain("Elija el conductor");
  });

  it("muestra las notas de la asignación vigente", () => {
    const assignments = [
      { createdAt: new Date(), active: false, notes: "Nota vieja", driver: { userId: null } },
      { createdAt: new Date(), active: true, notes: "Entregar llaves en garita", driver: { userId: null } },
    ];
    const rendered = html({ ...trip("ASSIGNED"), assignments });
    expect(rendered).toContain("Entregar llaves en garita");
    expect(rendered).not.toContain("Nota vieja");
  });
});

describe("fotos que adjunta operaciones", () => {
  it("adjuntar y ver solo para quien puede abrir evidencia; no para un viaje cancelado", () => {
    expect(offered("SCHEDULED", "Adjuntar foto")).toBe("OAM");
    expect(offered("CANCELLED", "Adjuntar foto")).toBe("");
    const withPhoto = {
      ...trip("SCHEDULED"),
      documents: [{ id: "d9", proofId: null, objectKey: "tenants/acme/trips/ACME-TR-0001/operations/1-ab-albaran.jpg", filename: "albaran.jpg" }],
    } as unknown as OperationsTrip;
    expect(render(withPhoto, "TENANT_OWNER")).toContain("albaran.jpg");
    expect(render(withPhoto, "DISPATCHER")).not.toContain("albaran.jpg");
  });
});

describe("paradas y estimación de ruta", () => {
  const estimated = (provider: string, status = "ESTIMATED") =>
    ({ ...trip("SCHEDULED"), routeEstimates: [{ provider, status, distanceMeters: 80_000, routeSummary: "Resumen de ruta" }] }) as unknown as OperationsTrip;

  it("las paradas se editan antes de salir y después solo se leen", () => {
    expect(offered("SCHEDULED", "Guardar paradas")).toBe("OAMD");
    expect(offered("IN_TRANSIT", "Guardar paradas")).toBe("");
    expect(offered("IN_TRANSIT", "Muelle 1")).toBe("OAMDS");
  });

  it("ADR-058: una empresa real no ve estimaciones simuladas ni el botón si no hay proveedor real", () => {
    const real = render(estimated("SIMULATED"), "TENANT_OWNER", {});
    expect(real).not.toContain("Resumen de ruta");
    expect(real).not.toContain("Estimación de ruta");
    expect(render(estimated("SIMULATED"), "TENANT_OWNER", { isDemo: true })).toContain("Resumen de ruta");
    expect(render(estimated("GOOGLE_ROUTES"), "TENANT_OWNER", {})).toContain("Resumen de ruta");
    expect(render(estimated("GOOGLE_ROUTES", "STALE"), "TENANT_OWNER", {})).not.toContain("Resumen de ruta");
  });
});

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
