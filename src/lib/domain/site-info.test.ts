import { describe, expect, it } from "vitest";
import { telHref, tripSiteEntries } from "./site-info";

type Stop = NonNullable<Parameters<typeof tripSiteEntries>[1]>[number];

const stop = (overrides: Partial<Stop> = {}): Stop => ({
  label: null,
  addressText: "Bodega 4, Tocumen",
  contactName: null,
  contactPhone: null,
  instructions: null,
  ...overrides,
});

describe("tripSiteEntries", () => {
  it("junta el contacto y las indicaciones de la solicitud y de cada parada", () => {
    const entries = tripSiteEntries(
      { cargoDetails: { contact: { name: "Marta", phone: "6000-1111" } }, customerNotes: " Entrar por la puerta 2 " },
      [stop({ label: "Entrega", contactName: "Luis", instructions: "Llamar al llegar" })],
    );
    expect(entries).toEqual([
      { label: "Servicio", contactName: "Marta", contactPhone: "6000-1111", instructions: "Entrar por la puerta 2" },
      { label: "Entrega", contactName: "Luis", contactPhone: null, instructions: "Llamar al llegar" },
    ]);
  });

  it("usa la dirección si la parada no tiene nombre y omite lo vacío", () => {
    expect(tripSiteEntries({ cargoDetails: null, customerNotes: "  " }, [stop(), stop({ contactPhone: "6000-2222" })])).toEqual([
      { label: "Bodega 4, Tocumen", contactName: null, contactPhone: "6000-2222", instructions: null },
    ]);
    expect(tripSiteEntries(null)).toEqual([]);
  });

  it("no toma las notas internas", () => {
    const request = { cargoDetails: {}, customerNotes: null, internalNotes: "Cliente moroso" };
    expect(tripSiteEntries(request)).toEqual([]);
  });
});

describe("telHref", () => {
  it("solo arma enlaces para algo que parece un teléfono", () => {
    expect(telHref("+507 6000-1111")).toBe("tel:+50760001111");
    expect(telHref("6000-1111")).toBe("tel:60001111");
    expect(telHref("ext. 12")).toBeNull();
    expect(telHref("123")).toBeNull();
  });
});
