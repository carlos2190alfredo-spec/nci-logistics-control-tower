import { describe, expect, it } from "vitest";
import { buildNavigationLinks, stopPlaces, type NavigationPlace } from "@/lib/domain/navigation-links";

const place = (overrides: Partial<NavigationPlace> = {}): NavigationPlace => ({
  name: "Bodega Central",
  address: "Zona Libre, Colón",
  latitude: 9.359,
  longitude: -79.901,
  ...overrides,
});

describe("enlaces a Google Maps y Waze (ADR-057)", () => {
  it("usa las coordenadas del lugar del catálogo cuando el nombre coincide", () => {
    const links = buildNavigationLinks("  bodega central ", [place()]);
    expect(new URL(links!.googleMaps).searchParams.get("destination")).toBe("9.359,-79.901");
    expect(new URL(links!.waze).searchParams.get("ll")).toBe("9.359,-79.901");
    expect(new URL(links!.waze).searchParams.get("navigate")).toBe("yes");
  });

  it("una parada con coordenadas y la misma dirección gana al catálogo; sin coordenadas no lo tapa", () => {
    const stops = [{ addressText: "Bodega Central", latitude: 9.1, longitude: -79.5 }];
    const at = (list: typeof stops | { addressText: string; latitude: null; longitude: null }[]) =>
      new URL(buildNavigationLinks("Bodega Central", [...stopPlaces(list), place()])!.waze).searchParams.get("ll");
    expect(at(stops)).toBe("9.1,-79.5");
    expect(at([{ addressText: "Bodega Central", latitude: null, longitude: null }])).toBe("9.359,-79.901");
  });

  it("sin coordenadas usa la dirección del lugar", () => {
    const links = buildNavigationLinks("Bodega Central", [place({ latitude: null, longitude: null })]);
    expect(new URL(links!.googleMaps).searchParams.get("destination")).toBe("Zona Libre, Colón");
    expect(new URL(links!.waze).searchParams.get("q")).toBe("Zona Libre, Colón");
    expect(new URL(links!.waze).searchParams.has("ll")).toBe(false);
  });

  it("sin lugar en el catálogo busca el texto del viaje", () => {
    const links = buildNavigationLinks("Puerto de Balboa", [place()]);
    expect(new URL(links!.googleMaps).searchParams.get("destination")).toBe("Puerto de Balboa");
    expect(new URL(links!.waze).searchParams.get("q")).toBe("Puerto de Balboa");
  });

  it("el nombre exacto gana al que solo difiere en mayúsculas", () => {
    const links = buildNavigationLinks("Bodega Central", [
      place({ name: "BODEGA CENTRAL", latitude: 1, longitude: 1 }),
      place(),
    ]);
    expect(new URL(links!.waze).searchParams.get("ll")).toBe("9.359,-79.901");
  });

  it.each([
    ["latitud fuera de rango", { latitude: 120 }],
    ["longitud no finita", { longitude: Number.NaN }],
    ["solo una coordenada", { longitude: null }],
  ])("ignora coordenadas inservibles: %s", (_label, overrides) => {
    const links = buildNavigationLinks("Bodega Central", [place(overrides)]);
    expect(new URL(links!.waze).searchParams.has("ll")).toBe(false);
    expect(new URL(links!.waze).searchParams.get("q")).toBe("Zona Libre, Colón");
  });

  it("un texto con caracteres de URL no puede añadir parámetros ni cambiar de sitio", () => {
    const links = buildNavigationLinks("Muelle 4 & navigate=no#https://example.com");
    const maps = new URL(links!.googleMaps);
    const waze = new URL(links!.waze);
    expect(maps.origin).toBe("https://www.google.com");
    expect(waze.origin).toBe("https://waze.com");
    expect(waze.searchParams.getAll("navigate")).toEqual(["yes"]);
    expect(waze.searchParams.get("q")).toBe("Muelle 4 & navigate=no#https://example.com");
    expect(maps.hash).toBe("");
  });

  it("recorta textos muy largos y no devuelve nada si no hay qué buscar", () => {
    expect(new URL(buildNavigationLinks("a".repeat(500))!.waze).searchParams.get("q")).toHaveLength(200);
    expect(buildNavigationLinks("   ")).toBeNull();
  });
});
