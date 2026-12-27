import { describe, expect, it } from "vitest";
import { portalListFilters, portalNoticeFilter } from "@/lib/server/portal-search";

const scope = { tenantId: "empresa-1", customerAccountId: "cliente-1" };

describe("portalNoticeFilter", () => {
  it("solo los avisos de la empresa y del cliente dirigidos a él, nunca los de operaciones o del conductor", () => {
    expect(portalNoticeFilter(scope, "Cliente Uno")).toEqual({
      ...scope,
      channel: "PORTAL",
      recipient: { in: ["customer", "Cliente Uno"] },
      NOT: { subject: { startsWith: "Viaje asignado " } },
    });
  });
});

describe("portalListFilters (ADR-080)", () => {
  it("con y sin búsqueda, las cuatro listas quedan atadas a la empresa y al cliente de la membresía", () => {
    for (const query of [null, "TR-0001"]) {
      for (const [list, where] of Object.entries(portalListFilters(scope, query))) {
        expect(where, `${list} ${query}`).toMatchObject(scope);
      }
    }
  });

  it("la búsqueda no quita los filtros de visibilidad del cliente", () => {
    const { incidents, documents, requests } = portalListFilters(scope, "algo");
    expect(incidents).toMatchObject({ visibleToCustomer: true });
    expect(documents).toMatchObject({ visibility: "CUSTOMER_VISIBLE" });
    expect(requests).toMatchObject({ NOT: { status: "CONVERTED", source: { not: "PORTAL" } } });
  });

  it("las relaciones por las que busca también exigen la misma empresa y cliente", () => {
    const { trips, incidents, documents } = portalListFilters(scope, "algo");
    expect(trips.OR).toContainEqual({ serviceRequest: { is: expect.objectContaining(scope) } });
    for (const where of [incidents, documents]) {
      expect(where.OR).toContainEqual({ trip: { is: expect.objectContaining(scope) } });
    }
  });

  it("no busca en campos internos y escapa los comodines", () => {
    const text = JSON.stringify(portalListFilters(scope, "50%_x"));
    for (const internal of ["internalNotes", "internalDescription", "resolution", "customerNotes"]) expect(text).not.toContain(`"${internal}"`);
    expect(text).toContain("50\\\\%\\\\_x");
  });

  it("sin texto no añade condiciones de búsqueda", () => {
    for (const where of Object.values(portalListFilters(scope, null))) expect(where).not.toHaveProperty("OR");
  });
});
