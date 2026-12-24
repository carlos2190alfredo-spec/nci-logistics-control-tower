import { getDb } from "@/lib/server/db";
import { summarizeCompliance, type ComplianceSummary } from "@/lib/compliance/summary";
import { filterDocsForRefs, tripEntityRefs } from "@/lib/compliance/eligibility";
import { pageBounds } from "@/lib/pagination/parse";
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
 * Una página de documentos (ADR-069). El semáforo y las cifras son de TODOS los documentos de la empresa: se
 * leen solo las columnas que deciden el estado y las filas completas se piden únicamente para la página.
 * `replaced` son las claves que ya tienen un documento verificado y sin vencer, aunque esté en otra página.
 */
export async function getCompliancePage(tenantId: string, requested: number, now: Date = new Date()) {
  const db = getDb();
  const all = await db.complianceDocument.findMany({
    where: { tenantId },
    orderBy: [{ expiresAt: "asc" }, { createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      entityType: true,
      entityId: true,
      documentType: true,
      status: true,
      expiresAt: true,
      alertDaysBefore: true,
      blocksDispatch: true,
    },
  });
  const { documents, light, counts, blockingCount } = summarizeCompliance(all, now);
  const { skip, take, ...bounds } = pageBounds(documents.length, requested);
  const onPage = documents.slice(skip, skip + take);
  const full = await db.complianceDocument.findMany({ where: { tenantId, id: { in: onPage.map((doc) => doc.id) } } });
  const byId = new Map(full.map((doc) => [doc.id, doc]));
  return {
    rows: onPage.flatMap((evaluated) => {
      const row = byId.get(evaluated.id);
      return row ? [{ ...row, ...evaluated }] : [];
    }),
    light,
    counts,
    blockingCount,
    unverified: documents.filter((doc) => doc.effectiveStatus === "PENDIENTE" || doc.effectiveStatus === "EN_REVISION").length,
    replaced: new Set(
      documents.filter((doc) => doc.status === "VIGENTE" && doc.effectiveStatus !== "VENCIDO").map(complianceKey),
    ),
    total: documents.length,
    ...bounds,
  };
}

export async function getComplianceDocument(tenantId: string, id: string) {
  return getDb().complianceDocument.findFirst({ where: { id, tenantId } });
}
