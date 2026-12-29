import type { MaintenanceAssetType } from "@/generated/prisma";
import { computeExpiry, reconcileStatus } from "@/lib/compliance/expiry";
import { normalizeFleetCode } from "@/lib/fleet/asset-code";
import { getDb } from "@/lib/server/db";

/**
 * Lo que cuelga de un vehículo o equipo para su ficha: documentos, órdenes de mantenimiento y viajes. Módulo SIN
 * "use server": el tenant y el activo llegan ya verificados por la página, que además decide qué bloque se pide según
 * el permiso y los módulos.
 */

/** Cuántas filas muestra cada bloque de la ficha. Se pide una más para poder decir que hay más. */
export const RECORD_LIMIT = 20;

/** Documentos de cumplimiento del activo. El de un vehículo puede estar registrado por su código o por su placa. */
export async function getAssetDocuments(tenantId: string, entityType: "VEHICULO" | "EQUIPO", references: string[], now: Date = new Date()) {
  const wanted = references.filter(Boolean);
  if (!wanted.length) return [];
  const documents = await getDb().complianceDocument.findMany({
    // Sin distinguir mayúsculas, como el semáforo y el despacho.
    where: { tenantId, entityType, entityId: { in: wanted, mode: "insensitive" } },
    orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    select: { id: true, name: true, documentType: true, number: true, status: true, expiresAt: true, alertDaysBefore: true, fileAttachmentId: true },
    take: RECORD_LIMIT + 1,
  });
  return documents.map((document) => ({
    ...document,
    effectiveStatus: reconcileStatus(
      document.status,
      computeExpiry({ expiresAt: document.expiresAt, alertDaysBefore: document.alertDaysBefore, now }).derived,
    ),
  }));
}

/** Órdenes de mantenimiento del activo, comparando el código como el resto del sistema (ADR-049). */
export async function getAssetOrders(tenantId: string, assetType: MaintenanceAssetType, code: string) {
  const wanted = normalizeFleetCode(code);
  const orders = await getDb().maintenanceOrder.findMany({
    where: { tenantId, assetType },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, assetCode: true, type: true, status: true, description: true, provider: true, cost: true,
      scheduledAt: true, completedAt: true, createdAt: true,
    },
    take: 5000,
  });
  return orders.filter((order) => normalizeFleetCode(order.assetCode) === wanted).slice(0, RECORD_LIMIT + 1);
}

/** Viajes en los que está o estuvo el vehículo o equipo (incluye los que después cambiaron de unidad). */
export async function getAssetTrips(tenantId: string, asset: { vehicleId: string } | { equipmentId: string }) {
  return getDb().trip.findMany({
    where: { tenantId, OR: [asset, { assignments: { some: { tenantId, ...asset } } }] },
    orderBy: { scheduledAt: "desc" },
    select: { id: true, reference: true, status: true, scheduledAt: true, origin: true, destination: true, vehicleId: true, equipmentId: true },
    take: RECORD_LIMIT + 1,
  });
}
