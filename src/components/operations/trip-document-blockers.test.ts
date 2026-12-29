import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripDocumentBlockers } from "@/components/operations/trip-document-blockers";

const html = (blockers: { text: string; exempt: boolean }[]) =>
  renderToStaticMarkup(createElement(TripDocumentBlockers, { tripId: "t1", blockers }));

describe("TripDocumentBlockers", () => {
  it("sin documentos no pinta nada", () => {
    expect(html([])).toBe("");
  });

  it("distingue lo que frena de lo cubierto por una excepción", () => {
    const mixed = html([{ text: "Licencia (C-1): vencido", exempt: false }, { text: "Seguro (V-1): vencido", exempt: true }]);
    expect(mixed).toContain("Documentos que frenan el despacho");
    expect(mixed).toContain("Seguro (V-1): vencido (con excepción aprobada)");
    expect(html([{ text: "Seguro (V-1): vencido", exempt: true }])).toContain("Documentos cubiertos por una excepción aprobada");
  });
});
