import { afterEach, describe, expect, it, vi } from "vitest";
import { parseMapLocation } from "./map-location";

const at = (latitude: number, longitude: number) => ({ ok: true, latitude, longitude });

describe("ubicación pegada en una parada (ADR-086)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["8.9824, -79.5199", at(8.9824, -79.5199)],
    ["(9,-79.9)", at(9, -79.9)],
    ["https://www.google.com/maps/place/Puerto/@8.95,-79.57,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d8.9553!4d-79.5661!16s", at(8.9553, -79.5661)],
    ["https://www.google.com/maps/place/Puerto/@8.95,-79.57,17z", at(8.95, -79.57)],
    ["https://www.google.com.pa/maps/@9.359,-79.901,15z", at(9.359, -79.901)],
    ["https://maps.google.com/?q=9.359,-79.901", at(9.359, -79.901)],
    ["https://www.google.com/maps/search/?api=1&query=9.1%2C-79.5", at(9.1, -79.5)],
    ["https://www.google.com/maps/search/9.073,+-79.383", at(9.073, -79.383)],
    ["https://www.google.com/maps/dir/?api=1&destination=9.1,-79.5", at(9.1, -79.5)],
    ["https://www.google.com/maps/dir/8.9,-79.5/9.3,-79.9/@9.1,-79.7,11z", at(9.3, -79.9)],
    ["Bodega Central\nwww.google.com/maps/@9.359,-79.901,15z", at(9.359, -79.901)],
  ])("lee %s", (input, expected) => {
    expect(parseMapLocation(input)).toEqual(expected);
  });

  it.each([
    ["91, 0", "fuera de rango"],
    ["0, -181", "fuera de rango"],
    ["https://maps.app.goo.gl/abc123", "enlaces cortos"],
    ["https://goo.gl/maps/abc", "enlaces cortos"],
    ["https://www.google.com/maps/dir/8.9,-79.5/Puerto/@9.1,-79.7,11z", "ruta"],
    ["https://www.google.com/maps/search/diesel/@9.1,-79.7,11z", "no se reconoce"],
    ["https://evil.test/maps/@9.359,-79.901,15z", "no se reconoce"],
    ["https://google.com.evil.test/maps/@9.359,-79.901", "no se reconoce"],
    ["8,9824 -79,5199", "no se reconoce"],
    ["Muelle 1", "no se reconoce"],
  ])("rechaza %s", (input, reason) => {
    expect(parseMapLocation(input)).toEqual({ ok: false, message: expect.stringContaining(reason) });
  });

  it("no hace ninguna petición", () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    parseMapLocation("https://maps.app.goo.gl/abc123");
    parseMapLocation("https://www.google.com/maps/@9.359,-79.901,15z");
    expect(request).not.toHaveBeenCalled();
  });
});
