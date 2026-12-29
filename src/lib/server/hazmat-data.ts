import { escapeLikePattern } from "@/lib/server/like";
import { hazmatSearchWhere } from "@/lib/server/list-search";
import { getDb } from "@/lib/server/db";
import { computeExpiry, reconcileStatus } from "@/lib/compliance/expiry";
import {
  assembleHazmatRequirements,
  type EvaluatedDoc,
} from "@/lib/hazmat/requirements";
import { evaluateHazmatReadiness, type HazmatReadiness } from "@/lib/hazmat/readiness";
import { pageBounds } from "@/lib/pagination/parse";
import type { ComplianceEntityType, HazmatShipment } from "@/generated/prisma";

export async function getHazmatShipment(tenantId: string, id: string) {
  return getDb().hazmatShipment.findFirst({ where: { id, tenantId } });
}

/**
 * Calcula la aptitud de cumplimiento (readiness) de una orden hazmat de forma
 * DETERMINISTA: resuelve los documentos de cumplimiento de las entidades de la
 * orden (conductor/cabezal/cisterna), evalúa su vencimiento y arma la checklist.
 * `now` inyectable para pruebas. La IA no interviene.
 */
export async function computeHazmatReadiness(
  tenantId: string,
  shipment: HazmatShipment,
  now: Date = new Date(),
): Promise<HazmatReadiness> {
  const refs: { entityType: ComplianceEntityType; entityId: string }[] = [];
  if (shipment.driverCode) refs.push({ entityType: "CONDUCTOR", entityId: shipment.driverCode });
  if (shipment.vehicleCode) refs.push({ entityType: "VEHICULO", entityId: shipment.vehicleCode });
  if (shipment.tankCode) refs.push({ entityType: "EQUIPO", entityId: shipment.tankCode });

  let evaluated: EvaluatedDoc[] = [];
  if (refs.length > 0) {
    const docs = await getDb().complianceDocument.findMany({
      where: {
        tenantId,
        OR: refs.map((r) => ({ entityType: r.entityType, entityId: { equals: escapeLikePattern(r.entityId.trim()), mode: "insensitive" as const } })),
      },
      take: 500,
    });
    evaluated = docs.map((d) => {
      const derived = computeExpiry({
        expiresAt: d.expiresAt,
        alertDaysBefore: d.alertDaysBefore,
        now,
      });
      return {
        entityType: d.entityType,
        entityId: d.entityId,
        effectiveStatus: reconcileStatus(d.status, derived.derived),
      };
    });
  }

  const requirements = assembleHazmatRequirements(
    {
      hazardClass: shipment.hazardClass,
      driverCode: shipment.driverCode,
      vehicleCode: shipment.vehicleCode,
      tankCode: shipment.tankCode,
      safetyDataSheetRef: shipment.safetyDataSheetRef,
      authorizedRoute: shipment.authorizedRoute,
      authorizedSchedule: shipment.authorizedSchedule,
      contingencyPlanRef: shipment.contingencyPlanRef,
    },
    evaluated,
  );

  return evaluateHazmatReadiness(requirements);
}

export type HazmatCounts = {
  total: number;
  active: number;
  blocked: number;
  needsReview: number;
};

/** Cifras de cabecera sobre TODAS las órdenes de la empresa, agregadas en la base. */
export async function getHazmatCounts(tenantId: string): Promise<HazmatCounts> {
  const groups = await getDb().hazmatShipment.groupBy({
    by: ["status", "complianceState"],
    where: { tenantId },
    _count: { _all: true },
  });
  const counts: HazmatCounts = { total: 0, active: 0, blocked: 0, needsReview: 0 };
  for (const { status, complianceState, _count } of groups) {
    const n = _count._all;
    counts.total += n;
    if (status !== "EXPEDIENTE_CERRADO" && status !== "CANCELADA") counts.active += n;
    if (complianceState === "NO_CUMPLE") counts.blocked += n;
    if (complianceState === "NO_VERIFICADO" || complianceState === "REQUIERE_APROBACION") counts.needsReview += n;
  }
  return counts;
}

/**
 * Una página de órdenes, las más recientes primero; `counts` son los de la empresa (ADR-069) y `total` el de la
 * lista, que con búsqueda es el de las coincidencias.
 */
export async function getHazmatPage(tenantId: string, requested: number, search = "") {
  const counts = await getHazmatCounts(tenantId);
  const where = search ? { tenantId, AND: [await hazmatSearchWhere(tenantId, search)] } : { tenantId };
  const total = search ? await getDb().hazmatShipment.count({ where }) : counts.total;
  const { skip, take, ...bounds } = pageBounds(total, requested);
  const rows = await getDb().hazmatShipment.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip,
    take,
  });
  return { rows, counts, total, ...bounds };
}
