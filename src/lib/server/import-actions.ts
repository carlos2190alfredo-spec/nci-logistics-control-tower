"use server";

import { revalidatePath } from "next/cache";
import { BULK_TRANSACTION_OPTIONS, MAX_IMPORT_BYTES } from "@/lib/catalog/limits";
import type { TenantPermission } from "@/lib/domain/tenant-permissions";
import { IMPORT_KIND_LABEL, isImportKind, validateImport, type ImportKind } from "@/lib/import/catalogs";
import { parseCsv } from "@/lib/import/csv";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { applyCatalogImport } from "@/lib/server/import-apply";
import { requireModuleEnabled } from "@/lib/server/modules";
import { PlanLimitError, planLimitMessage } from "@/lib/server/plan-limits";
import { enforceRateLimit } from "@/lib/server/rate-limit";

/** Cada tipo exige lo mismo que su alta a mano. */
const IMPORT_PERMISSION: Record<ImportKind, TenantPermission> = {
  customers: "tenant.catalogs.manage",
  vehicles: "tenant.catalogs.manage",
  equipment: "tenant.catalogs.manage",
  locations: "tenant.catalogs.manage",
  drivers: "tenant.drivers.manage",
  rates: "tenant.finance.manage",
};

/**
 * Importacion CSV de catalogos (ADR-038). El panel muestra una vista previa en el navegador, pero aqui se
 * revalida TODO: el servidor recibe texto, nunca confia en la vista previa ni en un tenant del archivo.
 */
export async function importCatalogCsvAction(
  tenantSlug: string,
  kindInput: string,
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const permission = isImportKind(kindInput) ? IMPORT_PERMISSION[kindInput] : "tenant.catalogs.manage";
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, permission);
  if (!isImportKind(kindInput)) return actionError("Tipo de importación no válido.");
  const kind = kindInput;
  if (kind === "rates") await requireModuleEnabled(tenant.id, "finance");

  const limit = await enforceRateLimit({
    scope: "catalog.import",
    key: `${tenant.id}:${user.id}`,
    limit: 10,
    windowSeconds: 3600,
  });
  if (!limit.allowed) return actionError("Demasiadas importaciones seguidas. Espere unos minutos e intente de nuevo.");

  const csv = formData.get("csv");
  if (typeof csv !== "string" || csv.trim() === "") return actionError("Seleccione un archivo CSV.");
  if (Buffer.byteLength(csv, "utf8") > MAX_IMPORT_BYTES) {
    return actionError("El archivo es demasiado grande. Divídalo en partes más pequeñas.");
  }

  const parsed = parseCsv(csv);
  if (!parsed.ok) return actionError(parsed.error);
  // Caracteres ilegibles (codificacion equivocada): no se guardan datos corruptos.
  if (parsed.warnings.length > 0) return actionError(parsed.warnings[0]);

  const validation = validateImport(kind, parsed);
  if (validation.headerIssues.length > 0) return actionError(validation.headerIssues.join(" "));
  if (validation.valid.length === 0) {
    return actionError(
      validation.invalid.length > 0
        ? `Ninguna fila es válida (${validation.invalid.length} con problemas). Revise el archivo con la vista previa.`
        : "El archivo no tiene filas para importar.",
    );
  }

  try {
    const outcome = await getDb().$transaction(async (tx) => {
      const result = await applyCatalogImport(tx, { tenantId: tenant.id, kind, rows: validation.valid, actorId: user.id });
      await audit({
        tenantId: tenant.id,
        actorId: user.id,
        actorRole: membership.role,
        action: "catalog.import",
        entity: "Catalog",
        entityId: tenant.id,
        after: {
          kind,
          created: result.created,
          skippedExisting: result.skippedExisting,
          invalid: validation.invalid.length,
          ...(result.rates ? { rates: result.rates, unresolved: result.unresolved } : {}),
        },
      }, tx);
      return result;
    }, BULK_TRANSACTION_OPTIONS);

    revalidatePath(`/t/${tenantSlug}`, "layout");

    const label = IMPORT_KIND_LABEL[kind].toLowerCase();
    const parts = [`Se importaron ${outcome.created} ${label}.`];
    if (outcome.skippedExisting > 0) parts.push(`${outcome.skippedExisting} ya existían y se omitieron.`);
    if (outcome.unresolved?.length) {
      parts.push(
        `${outcome.unresolved.length} sin importar porque el cliente o el servicio no existe, está apagado o hay varios con ese nombre (líneas ${outcome.unresolved.slice(0, 20).join(", ")}).`,
      );
    }
    if (validation.invalid.length > 0) {
      parts.push(`${validation.invalid.length} ${validation.invalid.length === 1 ? "fila tenía problemas y no se importó" : "filas tenían problemas y no se importaron"}.`);
    }
    if (outcome.created === 0) return actionError(`No se importó nada: ${parts.slice(1).join(" ") || "todas las filas ya existían."}`);
    return actionOk(parts.join(" "));
  } catch (error) {
    if (error instanceof PlanLimitError) return actionError(planLimitMessage(error, "import"));
    if (error instanceof RangeError) return actionError(error.message);
    throw error;
  }
}
