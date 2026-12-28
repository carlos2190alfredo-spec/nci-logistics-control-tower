import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Privacidad y términos: públicos, sin sesión, y el texto nunca se interpreta como HTML. */
const { legalDocument } = vi.hoisted(() => ({ legalDocument: { findFirst: vi.fn(), findMany: vi.fn() } }));
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ legalDocument }) }));

import { LegalLinks } from "@/components/legal/legal-links";
import { LegalPage } from "@/components/legal/legal-page";
import { middleware } from "@/middleware";

const html = async (element: Promise<ReturnType<typeof createElement> | null>) => {
  const resolved = await element;
  return resolved ? renderToStaticMarkup(resolved) : "";
};

beforeEach(() => {
  legalDocument.findFirst.mockReset().mockResolvedValue(null);
  legalDocument.findMany.mockReset().mockResolvedValue([]);
});

describe("páginas públicas", () => {
  it("sin publicación dicen que el texto está pendiente", async () => {
    expect(await html(LegalPage({ kind: "TERMS" }))).toContain("El texto está pendiente de publicación.");
  });

  it("muestra la última versión como párrafos planos", async () => {
    legalDocument.findFirst.mockResolvedValue({ body: "<script>x()</script>\n\nSegundo", version: 4, publishedAt: new Date() });
    const page = await html(LegalPage({ kind: "PRIVACY" }));
    expect(legalDocument.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { kind: "PRIVACY" }, orderBy: { version: "desc" } }));
    expect(page).toContain("&lt;script&gt;x()&lt;/script&gt;");
    expect(page).not.toContain("<script>");
    expect(page).toContain("Versión 4 ·");
    expect(page.match(/whitespace-pre-line/g)).toHaveLength(2);
  });

  it.each(["/privacidad", "/terminos"])("el middleware deja ver %s sin sesión", (path) => {
    const response = middleware(new NextRequest(`http://localhost${path}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});

describe("enlaces", () => {
  it("no hay enlaces mientras no haya texto publicado", async () => {
    expect(await html(LegalLinks({}))).toBe("");
  });

  it("solo enlaza lo publicado", async () => {
    legalDocument.findMany.mockResolvedValue([{ kind: "TERMS" }]);
    const links = await html(LegalLinks({}));
    expect(links).toContain('href="/terminos"');
    expect(links).not.toContain("/privacidad");
  });

  it("si la consulta falla, la página sigue sin enlaces", async () => {
    legalDocument.findMany.mockRejectedValue(new Error("sin base de datos"));
    expect(await html(LegalLinks({}))).toBe("");
  });
});
