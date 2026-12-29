import { getDb } from "@/lib/server/db";
import { computeExpiry, DISPATCH_BLOCKING_TYPES } from "@/lib/compliance/expiry";
import {
  summarizeCompliance,
  summarizeTallies,
  type ComplianceSummary,
  type ComplianceTally,
  type ComplianceTotals,
} from "@/lib/compliance/summary";
import { PANAMA_TZ, tenantLocalDate } from "@/lib/datetime";
import { filterDocsForRefs, tripEntityRefs } from "@/lib/compliance/eligibility";
import { pageBounds } from "@/lib/pagination/parse";
import { complianceSearchWhere } from "@/lib/server/list-search";
import type { ComplianceLight } from "@/lib/ui/compliance";
import type { ComplianceDocument } from "@/generated/prisma";

export type ComplianceDocumentRow = ComplianceDocument;

/** Viaje mínimo para evaluar elegibilidad (conductor + vehículo). */
export type EligibilityTrip = {
  id: string;
  driver: { code: string } | null;
  vehicle: { code: string; plate: string } | null;
};

/**
 * Calcula el semáforo de elegibilidad de varios viajes con UNA sola consulta
 * (evita N+1): trae los documentos del tenant una vez y filtra por viaje.
 * Advisory — no bloquea; sólo informa.
 */
export async function getTripsEligibility(
  tenantId: string,
  trips: EligibilityTrip[],
  now: Date = new Date(),
): Promise<Map<string, ComplianceLight>> {
  const result = new Map<string, ComplianceLight>();
  if (trips.length === 0) return result;

  const docs = await getDb().complianceDocument.findMany({
    where: { tenantId },
  });

  for (const trip of trips) {
    const refs = tripEntityRefs({
      driverCode: trip.driver?.code,
      vehicleCode: trip.vehicle?.code,
      vehiclePlate: trip.vehicle?.plate,
    });
    const relevant = filterDocsForRefs(docs, refs);
    // Sin documentos relevantes => no hay base para evaluar (GRIS: incompleto).
    if (relevant.length === 0) {
      result.set(trip.id, "GRIS");
      continue;
    }
    result.set(trip.id, summarizeCompliance(relevant, now).light);
  }

  return result;
}

/**
 * Trae los documentos de cumplimiento del tenant y calcula el semáforo global
 * de forma determinista. `now` inyectable para pruebas.
 */
export async function getComplianceOverview(
  tenantId: string,
  now: Date = new Date(),
): Promise<ComplianceSummary<ComplianceDocumentRow>> {
  const docs = await getDb().complianceDocument.findMany({
    where: { tenantId },
    orderBy: [{ expiresAt: "asc" }, { createdAt: "desc" }],
  });
  return summarizeCompliance(docs, now);
}

/** Entidad y tipo de un documento, sin distinguir mayúsculas. */
export function complianceKey(doc: { entityType: string; entityId: string; documentType: string }): string {
  return `${doc.entityType}:${doc.entityId}:${doc.documentType}`.toLowerCase();
}

/**
 * Semáforo y cifras de TODOS los documentos de la empresa, contados en la base sin traerlos.
 * El estado efectivo repite en SQL la regla de `computeExpiry` + `reconcileStatus` (ADR-064), con días de
 * calendario de Panamá: `tests/db/compliance-totals.db.test.ts` compara ambas. Si cambia una, cambia la otra.
 */
export async function getComplianceTotals(tenantId: string, now: Date = new Date()): Promise<ComplianceTotals> {
  const today = tenantLocalDate(now);
  const tallies = await getDb().$queryRaw<ComplianceTally[]>`
    WITH dated AS (
      SELECT
        status::text AS status,
        -- Solo cuentan como bloqueo los tipos que el despacho comprueba (canBlockDispatch).
        blocks_dispatch AND entity_type::text = ANY (${[...DISPATCH_BLOCKING_TYPES]}::text[]) AS blocks_dispatch,
        alert_days_before,
        -- Como eventDay(): una fecha sin hora (medianoche UTC) es ese día; un instante, su día en Panamá.
        CASE
          WHEN expires_at = date_trunc('day', expires_at) THEN expires_at::date
          ELSE ((expires_at AT TIME ZONE 'UTC') AT TIME ZONE ${PANAMA_TZ})::date
        END - ${today}::date AS days_left
      FROM compliance_documents
      WHERE tenant_id = ${tenantId}::uuid
    )
    SELECT
      CASE
        WHEN days_left < 0 AND status IN ('PENDIENTE', 'EN_REVISION') THEN 'VENCIDO'
        WHEN status IN ('PENDIENTE', 'EN_REVISION', 'RECHAZADO', 'SUSPENDIDO', 'REEMPLAZADO', 'NO_APLICABLE') THEN status
        WHEN days_left < 0 THEN 'VENCIDO'
        WHEN days_left <= ANY (alert_days_before) THEN 'PROXIMO_A_VENCER'
        ELSE 'VIGENTE'
      END AS "effectiveStatus",
      blocks_dispatch AS "blocksDispatch",
      count(*)::int AS count
    FROM dated
    GROUP BY 1, 2
  `;
  return summarizeTallies(tallies);
}

/**
 * De las entidades y tipos de `docs`, cuáles ya tienen un documento verificado y sin vencer (esté en la página
 * que esté). `lower()` compara sin distinguir mayúsculas, como la acción «Reemplazado».
 */
async function findReplacedKeys(tenantId: string, docs: ComplianceDocumentRow[], now: Date): Promise<Set<string>> {
  if (docs.length === 0) return new Set();
  const ids = docs.map((doc) => doc.id);
  const verified = await getDb().$queryRaw<{ entityType: string; entityId: string; documentType: string; expiresAt: Date | null }[]>`
    SELECT entity_type::text AS "entityType", entity_id AS "entityId", document_type AS "documentType", expires_at AS "expiresAt"
    FROM compliance_documents
    WHERE tenant_id = ${tenantId}::uuid
      AND status = 'VIGENTE'
      AND (entity_type, lower(entity_id), lower(document_type)) IN (
        SELECT entity_type, lower(entity_id), lower(document_type)
        FROM compliance_documents
        WHERE tenant_id = ${tenantId}::uuid AND id = ANY (${ids}::uuid[])
      )
  `;
  const current = verified.filter(
    (doc) => computeExpiry({ expiresAt: doc.expiresAt, alertDaysBefore: [], now }).derived !== "VENCIDO",
  );
  return new Set(current.map(complianceKey));
}

/**
 * Una página de documentos (ADR-069). El semáforo y las cifras son de TODOS los documentos de la empresa y se
 * cuentan en la base; de ahí solo salen las filas de la página. `replaced` cubre las entidades de esas filas.
 */
export async function getCompliancePage(tenantId: string, requested: number, now: Date = new Date(), search = "") {
  const { light, counts, blockingCount } = await getComplianceTotals(tenantId, now);
  // Con búsqueda, `total` es el de las coincidencias; las cifras de arriba siguen siendo de toda la empresa.
  const where = search ? { tenantId, AND: [complianceSearchWhere(search)] } : { tenantId };
  const total = search
    ? await getDb().complianceDocument.count({ where })
    : Object.values(counts).reduce((sum, n) => sum + n, 0);
  const { skip, take, ...bounds } = pageBounds(total, requested);
  const found = await getDb().complianceDocument.findMany({
    where,
    orderBy: [{ expiresAt: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
  });
  return {
    rows: summarizeCompliance(found, now).documents,
    light,
    counts,
    blockingCount,
    unverified: counts.PENDIENTE + counts.EN_REVISION,
    replaced: await findReplacedKeys(tenantId, found, now),
    total,
    ...bounds,
  };
}

export async function getComplianceDocument(tenantId: string, id: string) {
  return getDb().complianceDocument.findFirst({ where: { id, tenantId } });
}
