import { describe, expect, it } from "vitest";
import type { TripStatus } from "@/generated/prisma";
import type { LocalCommandRecord } from "@/lib/offline/db";
import { followsBlockedDeparture, projectTripStatus, selectEligible } from "@/lib/offline/queue-order";

function record(
  localSequence: number,
  nextStatus: TripStatus,
  extra: Partial<LocalCommandRecord> & { tripId?: string } = {},
): LocalCommandRecord {
  const { tripId = "trip-1", ...rest } = extra;
  return {
    localCommandId: `c${localSequence}`,
    ownerKey: "o",
    tenantSlug: "t",
    actionType: "trip.transition",
    status: "PENDING",
    attempts: 0,
    createdAt: 0,
    queuedAt: 0,
    localSequence,
    command: { payload: { actionType: "trip.transition", tripId, nextStatus } },
    ...rest,
  };
}

const renderedAt = "2026-01-01T12:00:00.000Z";

describe("projectTripStatus", () => {
  it("aplica en orden los pasos sin enviar del viaje", () => {
    const records = [record(2, "EN_ROUTE_TO_ORIGIN"), record(1, "DRIVER_CONFIRMED")];
    expect(projectTripStatus("ASSIGNED", "trip-1", records, "DRIVER", renderedAt)).toBe("EN_ROUTE_TO_ORIGIN");
  });

  it("cuenta lo confirmado después de leer los datos mostrados, y no lo confirmado antes", () => {
    const synced = (serverTimestamp: string) => [record(1, "DRIVER_CONFIRMED", { status: "SYNCED", serverTimestamp })];
    expect(projectTripStatus("ASSIGNED", "trip-1", synced("2026-01-01T12:00:01.000Z"), "DRIVER", renderedAt)).toBe("DRIVER_CONFIRMED");
    expect(projectTripStatus("ASSIGNED", "trip-1", synced("2026-01-01T11:59:59.000Z"), "DRIVER", renderedAt)).toBe("ASSIGNED");
  });

  it("ignora lo ya enviado, lo rechazado y lo de otro viaje", () => {
    const records = [
      record(1, "DRIVER_CONFIRMED", { status: "SYNCED" }),
      record(2, "DRIVER_CONFIRMED", { status: "CONFLICT" }),
      record(3, "DRIVER_CONFIRMED", { tripId: "trip-2" }),
    ];
    expect(projectTripStatus("ASSIGNED", "trip-1", records, "DRIVER", renderedAt)).toBe("ASSIGNED");
  });

  it("no aplica un salto que la máquina de estados no permite", () => {
    expect(projectTripStatus("ASSIGNED", "trip-1", [record(1, "DELIVERED")], "DRIVER", renderedAt)).toBe("ASSIGNED");
  });
});

describe("selectEligible", () => {
  const now = 1_000;

  it("un paso que espera su reintento retiene los posteriores del mismo viaje, no los de otro", () => {
    const records = [
      record(1, "DRIVER_CONFIRMED", { status: "RETRYABLE_ERROR", nextRetryAt: now + 1 }),
      record(2, "EN_ROUTE_TO_ORIGIN"),
      record(3, "DRIVER_CONFIRMED", { tripId: "trip-2" }),
    ];
    expect(selectEligible(records, now).map((item) => item.localSequence)).toEqual([3]);
  });

  it("tras volver a iniciar sesión no espera la espera creciente", () => {
    const records = [record(1, "DRIVER_CONFIRMED", { status: "RETRYABLE_ERROR", nextRetryAt: now + 60_000, lastErrorCode: "SESSION_EXPIRED" })];
    expect(selectEligible(records, now)).toHaveLength(1);
  });

  it("cuando toca el reintento salen todos en orden", () => {
    const records = [
      record(2, "EN_ROUTE_TO_ORIGIN"),
      record(1, "DRIVER_CONFIRMED", { status: "RETRYABLE_ERROR", nextRetryAt: now - 1 }),
    ];
    expect(selectEligible(records, now).map((item) => item.localSequence)).toEqual([1, 2]);
  });
});

describe("followsBlockedDeparture", () => {
  const blocked = record(1, "EN_ROUTE_TO_ORIGIN", { status: "REJECTED", lastErrorCode: "DEPARTURE_BLOCKED" });

  it("reconoce el paso que no se aplicó porque antes se frenó la salida", () => {
    const later = record(2, "ARRIVED_AT_ORIGIN", { status: "CONFLICT", lastErrorCode: "STATE_CONFLICT" });
    expect(followsBlockedDeparture(later, [blocked, later])).toBe(true);
  });

  it("no lo confunde con otro viaje, con un paso anterior ni con el propio rechazo", () => {
    const other = record(2, "ARRIVED_AT_ORIGIN", { status: "CONFLICT", tripId: "trip-2" });
    const earlier = record(0, "DRIVER_CONFIRMED", { status: "CONFLICT" });
    expect(followsBlockedDeparture(other, [blocked, other])).toBe(false);
    expect(followsBlockedDeparture(earlier, [blocked, earlier])).toBe(false);
    expect(followsBlockedDeparture(blocked, [blocked])).toBe(false);
  });
});
