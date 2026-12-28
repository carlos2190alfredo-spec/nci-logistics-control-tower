/** Lectura de los textos legales publicados. Archivo SIN "use server": no es un endpoint. */
import { LEGAL_KINDS, type LegalKind } from "@/lib/legal";
import { getDb } from "@/lib/server/db";
import { logger } from "@/lib/server/logger";

/** La versión publicada más reciente, o `null` si todavía no se publicó ninguna. */
export function getLegalDocument(kind: LegalKind) {
  return getDb().legalDocument.findFirst({
    where: { kind },
    orderBy: { version: "desc" },
    select: { body: true, version: true, publishedAt: true },
  });
}

/** Qué textos hay publicados, para poner sus enlaces. Si la consulta falla no hay enlaces: la página no se cae. */
export async function getPublishedLegalKinds(): Promise<LegalKind[]> {
  try {
    const rows = await getDb().legalDocument.findMany({ distinct: ["kind"], select: { kind: true } });
    return LEGAL_KINDS.filter((kind) => rows.some((row) => row.kind === kind));
  } catch (error) {
    logger.error("legal.links_failed", {
      service: "web",
      outcome: "FAILED",
      safeMessage: error instanceof Error ? error.message.slice(0, 200) : "error",
    });
    return [];
  }
}
