import { describe, expect, it } from "vitest";
import { containerDetails, summarizeCargo } from "@/lib/domain/cargo-summary";

describe("summarizeCargo", () => {
  it("resume contacto, contenedor y booking", () => {
    expect(
      summarizeCargo({
        contact: { name: "Ana Pérez", phone: "6000-0000" },
        container: { number: "MSCU1234567", size: "40", type: "HC", bookingReference: "BK-9" },
      }),
    ).toEqual({ contact: "Ana Pérez · 6000-0000", container: "MSCU1234567 · 40 · HC", booking: "BK-9" });
  });

  it.each([[null], [undefined], ["texto"], [42], [[]], [{}], [{ contact: 5, container: "x" }], [{ demo: true }]])(
    "devuelve null con %j",
    (input) => {
      expect(summarizeCargo(input)).toBeNull();
    },
  );

  it("recorta valores largos y colapsa espacios", () => {
    const result = summarizeCargo({ contact: { name: `  ${"a".repeat(200)}  b ` } });
    expect(result?.contact?.length).toBeLessThanOrEqual(60);
  });
});

describe("containerDetails", () => {
  it("da cada dato del contenedor con su etiqueta", () => {
    expect(
      containerDetails({ container: { number: "MSCU1", size: "40", shippingLine: "Naviera", sealNumber: "S-1", loadStatus: "EMPTY", emptyReturnRequired: true } }),
    ).toEqual([
      { label: "Contenedor", value: "MSCU1" },
      { label: "Tamaño y tipo", value: "40" },
      { label: "Naviera", value: "Naviera" },
      { label: "Sello", value: "S-1" },
      { label: "Estado de carga", value: "Vacío" },
      { label: "Devolver vacío", value: "Sí" },
    ]);
  });

  it.each([[null], [{}], [{ container: "x" }], [{ container: { emptyReturnRequired: false } }]])("sin datos con %j", (input) => {
    expect(containerDetails(input)).toEqual([]);
  });
});
