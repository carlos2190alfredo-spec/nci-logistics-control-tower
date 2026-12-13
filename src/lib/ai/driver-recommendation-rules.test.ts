import { describe, expect, it } from "vitest";
import { recommendDriverForTrip, type RecommendationInput } from "./driver-recommendation";

/** COD-14: criterios del recomendador que usaban datos equivocados. */
const driver = { id: "d1", name: "Juana", code: "D1", status: "AVAILABLE", tenantId: "t" };
const at = (iso: string) => new Date(`${iso}-05:00`);
const input = (extra: Partial<RecommendationInput>): RecommendationInput => ({
  tenantId: "t",
  tripId: "este-viaje",
  plannedStartAt: at("2026-12-14T23:00:00"), // lunes
  drivers: [driver],
  workSchedules: [],
  availabilityExceptions: [],
  assignedTrips: [],
  driverStats: [],
  ...extra,
});
const night = { driverId: "d1", dayOfWeek: "MONDAY" as const, startTimeLocal: "22:00", endTimeLocal: "06:00", isActive: true };

describe("recomendador", () => {
  it("un turno que cruza medianoche cubre las 23:00 y la madrugada siguiente", () => {
    for (const plannedStartAt of [at("2026-12-14T23:00:00"), at("2026-12-15T02:00:00")]) {
      const result = recommendDriverForTrip(input({ plannedStartAt, workSchedules: [night] }));
      expect(result.recommended?.reasons).toContain("Dentro de horario laboral");
    }
  });

  it("el propio viaje ya asignado no descarta a su conductor", () => {
    const result = recommendDriverForTrip(
      input({ assignedTrips: [{ tripId: "este-viaje", driverId: "d1", scheduledAt: at("2026-12-14T23:00:00"), status: "ASSIGNED" }] }),
    );
    expect(result.recommended?.driverId).toBe("d1");
  });

  it("descarta a quien la asignación rechazaría: solape de agenda o documento vencido", () => {
    const conflict = recommendDriverForTrip(
      input({ assignedTrips: [{ tripId: "otro", driverId: "d1", scheduledAt: at("2026-12-14T19:00:00"), status: "ASSIGNED" }] }),
    );
    expect(conflict.recommended).toBeNull();
    const blocked = recommendDriverForTrip(input({ drivers: [{ ...driver, blockReason: "Licencia vencida" }] }));
    expect(blocked.disqualified[0]?.disqualificationReason).toBe("Licencia vencida");
  });

  it("una ausencia parcial solo descarta dentro de sus horas, y se miran todas las del día", () => {
    const exceptions = [
      { driverId: "d1", date: new Date("2026-12-14T00:00:00Z"), type: "CUSTOM_UNAVAILABLE", startTimeLocal: "08:00", endTimeLocal: "10:00" },
    ];
    expect(recommendDriverForTrip(input({ availabilityExceptions: exceptions })).recommended?.driverId).toBe("d1");
    const both = [...exceptions, { driverId: "d1", date: new Date("2026-12-14T00:00:00Z"), type: "SICK_LEAVE" }];
    expect(recommendDriverForTrip(input({ availabilityExceptions: both })).recommended).toBeNull();
  });
});
