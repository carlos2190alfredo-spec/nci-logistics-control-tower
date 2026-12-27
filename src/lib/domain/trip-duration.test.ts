import { describe, expect, it } from "vitest";
import { newTripInputSchema, safeParseInput } from "@/lib/catalog/schemas";
import { durationHoursValue, durationSecondsFromHours } from "@/lib/domain/trip-duration";

describe("duración estimada del viaje", () => {
  it("convierte horas con coma o punto a segundos y vuelve", () => {
    expect(durationSecondsFromHours("2,5")).toBe(9000);
    expect(durationSecondsFromHours(" 0.25 ")).toBe(900);
    expect(durationSecondsFromHours("720")).toBe(2_592_000);
    expect(durationHoursValue(9000)).toBe("2.5");
    expect(durationHoursValue(3600)).toBe("1");
  });

  it.each(["", "0", "0.1", "721", "-1", "1e3", "2 h"])("rechaza «%s»", (text) => {
    expect(durationSecondsFromHours(text)).toBeNull();
  });

  it("en «Nuevo viaje» es opcional y sale en segundos", () => {
    const base = {
      customerAccountId: "11111111-1111-4111-8111-111111111111",
      serviceTypeId: "22222222-2222-4222-8222-222222222222",
      origin: "Colón",
      destination: "David",
      scheduledAt: "2099-03-01T08:00",
      clientRequestKey: "33333333-3333-4333-8333-333333333333",
    };
    expect(safeParseInput(newTripInputSchema, base).data?.durationHours).toBeUndefined();
    expect(safeParseInput(newTripInputSchema, { ...base, durationHours: "3" }).data?.durationHours).toBe(10800);
    expect(safeParseInput(newTripInputSchema, { ...base, durationHours: "mil" }).success).toBe(false);
  });
});
