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
import { blockingDocumentsNow, filterDocsForRefs, tripEntityRefs, type EntityRef } from "@/lib/compliance/eligibility";
import { hasActiveException } from "@/lib/compliance/exceptions";
import { missingNames } from "@/lib/compliance/rules";
import { cargoContainerNumber } from "@/lib/domain/cargo-summary";
import { DELIVERED_TRIP_STATUSES } from "@/lib/domain/resource-conflict";
import { TERMINAL_TRIP_STATUSES } from "@/lib/domain/state-machine";
import { findMissingForUnits, getRulesInForce } from "@/lib/server/compliance-rules-data";
import { hazmatAllowsDispatch } from "@/lib/hazmat/readiness";
import { hazmatCrewMismatches } from "@/lib/hazmat/resources";
import { computeHazmatReadiness } from "@/lib/server/hazmat-data";
import { blockingCodesFor, findBlockingOrders } from "@/lib/server/maintenance-data";
import { pageBounds } from "@/lib/pagination/parse";
import { complianceSearchWhere } from "@/lib/server/list-search";
import type { ComplianceLight } from "@/lib/ui/compliance";
import type { ComplianceDocument, TripStatus } from "@/generated/prisma";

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

/** Lo necesario de un viaje para saber qué documentos lo frenan. */
export type BlockerTrip = {
  id: string;
  status: TripStatus;
  driver: { code: string } | null;
  vehicle: { code: string; plate: string } | null;
  equipment: { code: string; plate?: string | null } | null;
  customerAccount: { code: string; name: string };
  serviceRequest: { cargoDetails: unknown } | null;
};

/** Algo que impide que el viaje salga o se despache; `exempt` si hay una excepción aprobada. */
export type TripBlocker = { text: string; exempt: boolean };

const BLOCKED_LABEL: Partial<Record<ComplianceDocument["status"], string>> = {
  VENCIDO: "vencido",
  SUSPENDIDO: "suspendido",
  RECHAZADO: "rechazado",
};

const CLOSED_HAZMAT = ["CANCELADA", "EXPEDIENTE_CERRADO"] as const;

/**
 * Lo que impide que cada viaje sin entregar salga (ADR-087). Es la única regla de la salida (`departureProblem`) y la
 * que pinta la tarjeta, con los criterios de `checkDispatchGates`:
 * - documentos que bloquean de conductor, cabezal y equipo, y lo que una regla de la empresa exige (excepción del viaje
 *   o del activo);
 * - documentos de la empresa, el cliente y el contenedor (solo excepción del viaje);
 * - orden de mantenimiento que bloquea el cabezal o el equipo (excepción de mantenimiento);
 * - carga peligrosa sin aprobar (sin excepción), aprobada con otros recursos (excepción del viaje) o que dejó de
 *   cumplir desde que se aprobó (sin excepción, como al despachar la propia orden).
 * Consultas en bloque para toda la página de viajes.
 */
export async function getTripsBlockers(tenantId: string, trips: BlockerTrip[], now: Date = new Date()): Promise<Map<string, TripBlocker[]>> {
  const open = trips.filter(
    (trip) => !TERMINAL_TRIP_STATUSES.includes(trip.status) && !DELIVERED_TRIP_STATUSES.includes(trip.status),
  );
  const result = new Map<string, TripBlocker[]>();
  if (open.length === 0) return result;

  const db = getDb();
  const tripIds = open.map((trip) => trip.id);
  const [documents, exceptions, containers, rules, maintenance, hazmat] = await Promise.all([
    db.complianceDocument.findMany({ where: { tenantId, blocksDispatch: true } }),
    db.complianceException.findMany({
      where: { tenantId, revokedAt: null },
      select: { gate: true, scope: true, targetKey: true, expiresAt: true, revokedAt: true },
    }),
    db.container.findMany({
      where: { tenantId, tripId: { in: tripIds }, status: { not: "CANCELADO" } },
      select: { tripId: true, reference: true, containerNumber: true },
    }),
    getRulesInForce(tenantId, now),
    findBlockingOrders(tenantId),
    db.hazmatShipment.findMany({
      where: { tenantId, tripId: { in: tripIds }, status: { notIn: [...CLOSED_HAZMAT] } },
      orderBy: { reference: "asc" },
    }),
  ]);
  const blocking = blockingDocumentsNow(documents, now);
  const units = (trip: BlockerTrip) => [
    ...(trip.driver ? [{ entityType: "CONDUCTOR" as const, code: trip.driver.code }] : []),
    ...(trip.vehicle ? [{ entityType: "VEHICULO" as const, code: trip.vehicle.code, plate: trip.vehicle.plate }] : []),
    ...(trip.equipment ? [{ entityType: "EQUIPO" as const, code: trip.equipment.code }] : []),
  ];
  const missing = await findMissingForUnits(tenantId, rules.filter((rule) => rule.blocks), open.flatMap(units), now);
  // Un documento de la orden pudo vencer o rechazarse después de aprobarla.
  const readiness = new Map(
    await Promise.all(
      hazmat.filter((order) => order.approvedAt).map(async (order) => [order.id, await computeHazmatReadiness(tenantId, order, now)] as const),
    ),
  );

  for (const trip of open) {
    const assetKeys = units(trip).map((unit) => `${unit.entityType}:${unit.code}`);
    const assetExempt = hasActiveException(exceptions, "COMPLIANCE", { tripId: trip.id, assetKeys }, now);
    const tripExempt = hasActiveException(exceptions, "COMPLIANCE", { tripId: trip.id, assetKeys: [] }, now);
    const unitRefs = tripEntityRefs({
      driverCode: trip.driver?.code,
      vehicleCode: trip.vehicle?.code,
      vehiclePlate: trip.vehicle?.plate,
      equipmentCode: trip.equipment?.code,
    });
    const tripRefs: EntityRef[] = [
      ...[trip.customerAccount.code, trip.customerAccount.name].map((entityId) => ({ entityType: "CLIENTE" as const, entityId })),
      ...[
        ...containers.filter((row) => row.tripId === trip.id).flatMap((row) => [row.reference, row.containerNumber]),
        cargoContainerNumber(trip.serviceRequest?.cargoDetails),
      ].flatMap((entityId) => (entityId ? [{ entityType: "CONTENEDOR" as const, entityId }] : [])),
    ];
    const describe = (exempt: boolean) => (doc: (typeof blocking)[number]) => ({
      text: `${doc.name} (${doc.entityId}): ${BLOCKED_LABEL[doc.effectiveStatus] ?? "no vigente"}`,
      exempt,
    });
    const workshop = blockingCodesFor(maintenance, trip.vehicle?.code ?? null, trip.equipment?.code);
    const orders = hazmat.filter((order) => order.tripId === trip.id);
    const unapproved = orders.filter((order) => !order.approvedAt).map((order) => order.reference);
    const rows: TripBlocker[] = [
      ...filterDocsForRefs(blocking, unitRefs).map(describe(assetExempt)),
      ...[...blocking.filter((doc) => doc.entityType === "TENANT"), ...filterDocsForRefs(blocking, tripRefs)].map(describe(tripExempt)),
      ...units(trip).flatMap((unit) => {
        const rows = missing.filter((row) => row.unit.entityType === unit.entityType && row.unit.code === unit.code);
        return rows.length ? [{ text: `Falta documento exigido: ${missingNames(rows)}`, exempt: assetExempt }] : [];
      }),
      ...(workshop.length
        ? [{
            text: `Mantenimiento bloqueante abierto para ${workshop.join(", ")}`,
            exempt: hasActiveException(exceptions, "MAINTENANCE", { tripId: trip.id, assetKeys }, now),
          }]
        : []),
      ...(unapproved.length ? [{ text: `Carga peligrosa sin aprobar en este viaje: ${unapproved.join(", ")}`, exempt: false }] : []),
      ...orders.flatMap((order) => {
        const check = readiness.get(order.id);
        if (!check) return [];
        const differences = trip.driver || trip.vehicle ? hazmatCrewMismatches(order, trip) : [];
        return [
          ...(differences.length
            ? [{ text: `Orden ${order.reference} de carga peligrosa aprobada con otros recursos: ${differences.join(", ")}`, exempt: tripExempt }]
            : []),
          ...(hazmatAllowsDispatch(check.state)
            ? []
            : [{ text: `Orden ${order.reference} de carga peligrosa ya no cumple: ${check.blockingIssues.map((issue) => issue.label).join(", ")}`, exempt: false }]),
        ];
      }),
    ];
    if (rows.length) result.set(trip.id, rows);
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
