import { describe, expect, it } from "vitest";
import { parseTripFilters, requestedPeriod, tripFilterParams, tripFilterWhere } from "./trip-filters";

const NOW = new Date("2026-12-15T12:00:00Z");
const ID = "7b0c3b9e-6f1a-4a3e-9d0f-0a4f0f2f9a11";

const parse = (params: Record<string, string>, history = true) => parseTripFilters(params, { history, now: NOW });

describe("filtros de viajes", () => {
  it("sin parámetros no filtra nada más que el estado del historial", () => {
    const filters = parse({});
    expect(filters.error).toBeUndefined();
    expect(tripFilterWhere("t1", filters, { history: true })).toEqual({ tenantId: "t1", status: { in: ["CLOSED", "CANCELLED"] } });
    expect(tripFilterWhere("t1", filters, { history: false })).toEqual({ tenantId: "t1" });
  });

  it("las fechas son días de Panamá y bastan sin elegir «Personalizado»", () => {
    const period = requestedPeriod({ periodo: "todo", desde: "2026-11-01", hasta: "2026-11-30" }, NOW);
    expect(period.from?.toISOString()).toBe("2026-11-01T05:00:00.000Z");
    expect(period.toExclusive?.toISOString()).toBe("2026-12-01T05:00:00.000Z");
  });

  it("combina cliente, conductor, unidad, estado y referencia", () => {
    const filters = parse({ q: " TR-1 ", cliente: ID, conductor: ID, unidad: `e-${ID}`, estado: "CANCELLED" });
    expect(filters.error).toBeUndefined();
    expect(tripFilterWhere("t1", filters, { history: true })).toEqual({
      tenantId: "t1",
      status: "CANCELLED",
      customerAccountId: ID,
      driverId: ID,
      equipmentId: ID,
      reference: { contains: "TR-1", mode: "insensitive" },
    });
    expect(tripFilterParams(filters)).toEqual({ q: "TR-1", cliente: ID, conductor: ID, unidad: `e-${ID}`, estado: "CANCELLED" });
  });

  it.each([
    [{ cliente: "abc" }],
    [{ unidad: "x-1" }],
    [{ estado: "IN_TRANSIT" }],
    [{ estado: "toString" }],
    [{ periodo: "personalizado", desde: "31/12/2026" }],
  ])("avisa de un dato que no entiende: %o", (params) => {
    expect(parse(params).error).toBeTruthy();
  });

  it("los comodines se buscan como texto", () => {
    expect(tripFilterWhere("t1", parse({ q: "50%" }), { history: true }).reference).toEqual({ contains: "50\\%", mode: "insensitive" });
  });
});
