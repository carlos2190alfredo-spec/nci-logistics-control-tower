import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripLinkedCargo } from "@/components/operations/trip-linked-cargo";
import type { TripCargo } from "@/lib/server/trip-cargo";

const container = {
  id: "c1",
  tripId: "t1",
  reference: "ACME-TR-0001-CONT",
  status: "SOLICITUD_RECIBIDA",
  containerNumber: "MSCU1",
  sealNumber: null,
  booking: null,
  availableAt: null,
  appointmentAt: null,
  pickupDeadline: new Date("2027-01-01T12:00:00Z"),
  gateOutAt: null,
  returnDeadline: new Date("2027-02-01T12:00:00Z"),
  emptyReturnedAt: null,
} as const;
const order = {
  id: "h1",
  tripId: "t1",
  reference: "HZ-1",
  productName: "Diésel",
  unNumber: "UN1202",
  hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
  approvedAt: null,
  emergencyContacts: null,
  authorizedRoute: null,
  authorizedSchedule: null,
} as const;
const cargo = { containers: [container], hazmat: [order] } as unknown as TripCargo;

const render = (props: Partial<Parameters<typeof TripLinkedCargo>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(TripLinkedCargo, {
      cargo,
      tenantSlug: "acme",
      tripId: "t1",
      showContainers: true,
      showHazmat: true,
      linkHazmat: true,
      now: new Date("2027-01-15T12:00:00Z"),
      ...props,
    }),
  );

describe("TripLinkedCargo", () => {
  it("muestra plazos, marca solo el vencido y enlaza la carga peligrosa", () => {
    const html = render();
    expect(html).toContain("/t/acme/containers/c1");
    expect(html).toContain("Retirar antes de");
    expect(html).toContain("Devolver vacío antes de");
    expect(html.match(/· vencido/g)).toHaveLength(1);
    expect(html).toContain("/t/acme/hazmat/h1");
    expect(html).toContain("Sin aprobar");
    expect(html).toContain("UN1202");
  });

  it("respeta el permiso y el módulo", () => {
    expect(render({ showContainers: false, showHazmat: false })).toBe("");
    const html = render({ showContainers: false, linkHazmat: false });
    expect(html).not.toContain("/containers/");
    expect(html).not.toContain("/hazmat/");
    expect(html).toContain("HZ-1");
  });
});
