import { describe, expect, it } from "vitest";
import { assetLabel } from "./asset-label";

describe("assetLabel", () => {
  it("añade al código lo que permite reconocer el recurso", () => {
    expect(assetLabel("VH-1", "Cabezal", "AB1234")).toBe("VH-1 · Cabezal · AB1234");
    expect(assetLabel("DR-1", "Carlos Pérez")).toBe("DR-1 · Carlos Pérez");
  });

  it("omite lo vacío y lo que repite el código", () => {
    expect(assetLabel("VH-2", null, "  ", undefined, "vh-2")).toBe("VH-2");
  });
});
