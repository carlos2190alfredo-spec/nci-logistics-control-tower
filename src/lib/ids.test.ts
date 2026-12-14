import { describe, expect, it } from "vitest";
import { isUuid } from "./ids";

describe("isUuid (CR-06)", () => {
  it("acepta un id de la base y rechaza lo que haría fallar la consulta", () => {
    expect(isUuid("00000000-0000-4000-8000-000000000001")).toBe(true);
    for (const value of ["abc", "", "00000000-0000-4000-8000-00000000000", "../x"]) expect(isUuid(value), value).toBe(false);
  });
});
