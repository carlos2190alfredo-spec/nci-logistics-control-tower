"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseForm } from "@/lib/catalog/form";
import { LEGAL_KINDS, LEGAL_PAGES, MAX_LEGAL_BODY } from "@/lib/legal";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requirePlatformRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { isUniqueViolation } from "@/lib/server/db-errors";
import { choice, requiredText } from "@/lib/server/form-schemas";
import { requireRecentIdentity } from "@/lib/server/recent-identity";

const publishSchema = z.object({
  kind: choice(LEGAL_KINDS, "el documento"),
  body: requiredText("el texto", 1, MAX_LEGAL_BODY),
});

/**
 * Publica un texto legal. Nunca se edita una fila: cada publicación es una versión nueva y la anterior se conserva.
 * La auditoría anota versión y longitud, no el texto (ya está en su propia tabla).
 */
export async function publishLegalDocumentAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await requirePlatformRole(["PLATFORM_SUPER_ADMIN"]);
  const identity = await requireRecentIdentity();
  if (identity) return identity;

  // El navegador manda los saltos de línea como CRLF; el carácter nulo no cabe en una columna de texto.
  const raw = formData.get("body");
  if (typeof raw === "string") formData.set("body", raw.replace(/\r\n?/g, "\n").replaceAll("\u0000", ""));
  const form = parseForm(publishSchema, formData);
  if (!form.ok) return actionError(form.message, { fieldErrors: form.fieldErrors });
  const { kind, body } = form.data;

  let version: number | null;
  try {
    version = await getDb().$transaction(async (tx) => {
      const last = await tx.legalDocument.findFirst({
        where: { kind },
        orderBy: { version: "desc" },
        select: { version: true, body: true },
      });
      if (last?.body === body) return null;
      const created = await tx.legalDocument.create({
        data: { kind, body, version: (last?.version ?? 0) + 1, publishedById: user.id },
      });
      await audit({
        actorId: user.id,
        actorRole: user.platformRole,
        action: "platform.legal.publish",
        entity: "LegalDocument",
        entityId: created.id,
        before: last ? { kind, version: last.version } : undefined,
        after: { kind, version: created.version, length: body.length },
      }, tx);
      return created.version;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return actionError("Se publicó otra versión al mismo tiempo. Recargue la página y revise el texto vigente.");
  }
  if (version === null) return actionOk("El texto es igual al publicado: no se creó una versión nueva.");

  revalidatePath("/platform/legal");
  revalidatePath(LEGAL_PAGES[kind].path);
  return actionOk(`${LEGAL_PAGES[kind].title}: versión ${version} publicada.`);
}
