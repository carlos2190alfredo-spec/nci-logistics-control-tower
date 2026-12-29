import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RejectedEvidenceNotice } from "@/components/offline/rejected-evidence-notice";

const html = (trips: { id: string; reference: string; reason: string | null }[]) =>
  renderToStaticMarkup(createElement(RejectedEvidenceNotice, { trips }));

describe("RejectedEvidenceNotice", () => {
  it("sin rechazos no pinta nada", () => {
    expect(html([])).toBe("");
  });

  it("dice qué viaje, el motivo y enlaza a su tarjeta", () => {
    const markup = html([{ id: "t1", reference: "VJ-1", reason: "Falta la foto" }]);
    expect(markup).toContain("Le rechazaron una evidencia");
    expect(markup).toContain('href="#viaje-t1"');
    expect(markup).toContain("Motivo: Falta la foto");
  });
});
