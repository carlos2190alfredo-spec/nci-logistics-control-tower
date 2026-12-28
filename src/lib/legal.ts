/** Textos legales de la plataforma (ADR-086): nombres y direcciones. PURO. El texto lo escribe y publica el propietario. */
export const LEGAL_KINDS = ["PRIVACY", "TERMS"] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

export const LEGAL_PAGES: Record<LegalKind, { title: string; path: string }> = {
  PRIVACY: { title: "Política de privacidad", path: "/privacidad" },
  TERMS: { title: "Términos de uso", path: "/terminos" },
};

export const MAX_LEGAL_BODY = 100_000;

/** Párrafos separados por una línea en blanco. Se pintan como texto, nunca como HTML. */
export function legalParagraphs(body: string): string[] {
  return body
    .split(/\n[ \t]*\n/)
    .map((paragraph) => paragraph.replace(/^\n+/, "").trimEnd())
    .filter(Boolean);
}
