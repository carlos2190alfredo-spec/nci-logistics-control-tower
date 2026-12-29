import { describe, expect, it } from "vitest";
import type { TripStatus } from "@/generated/prisma";
import { portalTimeline } from "@/lib/domain/portal-timeline";

const event = (id: string, fromStatus: TripStatus | null, toStatus: TripStatus, note: string | null = null, day = 1) => ({
  id,
  fromStatus,
  toStatus,
  note,
  createdAt: new Date(Date.UTC(2027, 0, day)),
});

describe("portalTimeline", () => {
  it("muestra el estado y nunca la nota del evento", () => {
    const steps = portalTimeline([
      event("2", "LOADING_OR_PICKUP", "IN_TRANSIT", "Ojo: el cliente debe dos facturas", 3),
      event("1", "ASSIGNED", "DRIVER_CONFIRMED", "Acción registrada por conductor (offline sync).", 2),
    ]);
    expect(steps.map((step) => step.title)).toEqual(["En tránsito", "Unidad asignada"]);
  });

  it("junta los pasos que se ven igual y conserva la fecha en que empezó", () => {
    const steps = portalTimeline([
      event("3", "WAITING_AT_ORIGIN", "LOADING_OR_PICKUP", null, 3),
      event("2", "ARRIVED_AT_ORIGIN", "WAITING_AT_ORIGIN", null, 2),
      event("1", "EN_ROUTE_TO_ORIGIN", "ARRIVED_AT_ORIGIN", null, 1),
    ]);
    expect(steps).toEqual([expect.objectContaining({ id: "1", title: "Operación en origen", createdAt: new Date(Date.UTC(2027, 0, 1)) })]);
  });

  it("la reprogramación conserva su texto con la fecha nueva", () => {
    const note = "Servicio reprogramado para el 5 ene 2027.";
    expect(portalTimeline([event("1", "ASSIGNED", "ASSIGNED", note)])[0]!.title).toBe(note);
  });
});
