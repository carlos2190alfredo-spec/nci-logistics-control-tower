import type { Driver, Equipment, Prisma, Vehicle } from "@/generated/prisma";
import { blockingDocumentsNow, filterDocsForRefs, unverifiedDocumentsNow, type EntityRef } from "@/lib/compliance/eligibility";
import { missingNames } from "@/lib/compliance/rules";
import { hasActiveException } from "@/lib/compliance/exceptions";
import { cargoContainerNumber } from "@/lib/domain/cargo-summary";
import { isDriverAuthorized } from "@/lib/domain/driver-authorizations";
import { hazmatCrewMismatches } from "@/lib/hazmat/resources";
import { fleetWarnings, knownCargoKg } from "@/lib/fleet/load";
import { findMissingForUnits, getRulesInForce } from "@/lib/server/compliance-rules-data";
import { getDb } from "@/lib/server/db";
import { findBlockingOrderCodes } from "@/lib/server/maintenance-data";

/**
 * Guardas de despacho de una combinación vehículo, equipo y conductor para un viaje: disponibilidad,
 * autorización, mantenimiento y documentos. Las usan la asignación y el cambio en ruta (ADR-072).
 * Sin "use server". Todo lo que recibe ya se leyó acotado al tenant de la sesión.
 */
type Combination = {
  tenantId: string;
  vehicle: Vehicle;
  equipment: Equipment | null;
  driver: Driver;
};

const unavailableNames = (vehicle: { code: string; status?: string } | null, equipment: { code: string; status?: string } | null | undefined, driver: { code: string; status?: string } | null, codes: { vehicle: string; equipment: string | null; driver: string }) =>
  [
    vehicle?.status !== "AVAILABLE" ? `vehículo ${codes.vehicle}` : null,
    codes.equipment && equipment?.status !== "AVAILABLE" ? `equipo ${codes.equipment}` : null,
    driver?.status !== "AVAILABLE" ? `conductor ${codes.driver}` : null,
  ].filter(Boolean);

const TRIP_DOCUMENT_TYPES = ["TENANT", "CLIENTE", "CONTENEDOR"] as const;

const DOCUMENT_SELECT = {
  status: true,
  expiresAt: true,
  alertDaysBefore: true,
  blocksDispatch: true,
  entityType: true,
  entityId: true,
  name: true,
} satisfies Prisma.ComplianceDocumentSelect;

/** Documentos que bloquean del conductor, el vehículo y el equipo elegidos. */
function findUnitDocuments(tenantId: string, vehicle: Vehicle, equipment: Equipment | null, driver: Driver) {
  return getDb().complianceDocument.findMany({
    where: {
      tenantId,
      blocksDispatch: true,
      OR: [
        // Sin distinguir mayúsculas, como el semáforo y hazmat.
        { entityType: "CONDUCTOR", entityId: { in: [driver.code].filter(Boolean), mode: "insensitive" } },
        { entityType: "VEHICULO", entityId: { in: [vehicle.code, vehicle.plate].filter(Boolean), mode: "insensitive" } },
        ...(equipment
          ? [{ entityType: "EQUIPO" as const, entityId: { in: [equipment.code].filter(Boolean), mode: "insensitive" as const } }]
          : []),
      ],
    },
    select: DOCUMENT_SELECT,
  });
}

/** Documentos que bloquean de la empresa, del cliente del viaje y de su contenedor (ADR-087). */
async function findTripDocuments(tenantId: string, tripId: string) {
  const db = getDb();
  const docs = await db.complianceDocument.findMany({
    where: { tenantId, blocksDispatch: true, entityType: { in: [...TRIP_DOCUMENT_TYPES] } },
    select: DOCUMENT_SELECT,
  });
  // Los de la empresa valen para todos los viajes: sin otros no hace falta mirar el viaje.
  const company = docs.filter((doc) => doc.entityType === "TENANT");
  if (company.length === docs.length) return company;

  const [trip, containers] = await Promise.all([
    db.trip.findFirst({
      where: { id: tripId, tenantId },
      select: { customerAccount: { select: { code: true, name: true } }, serviceRequest: { select: { cargoDetails: true } } },
    }),
    db.container.findMany({
      where: { tenantId, tripId, status: { not: "CANCELADO" } },
      select: { reference: true, containerNumber: true },
    }),
  ]);
  const refs: EntityRef[] = [
    ...[trip?.customerAccount.code, trip?.customerAccount.name].flatMap((entityId) =>
      entityId ? [{ entityType: "CLIENTE" as const, entityId }] : [],
    ),
    ...[
      ...containers.flatMap((container) => [container.reference, container.containerNumber]),
      cargoContainerNumber(trip?.serviceRequest?.cargoDetails),
    ].flatMap((entityId) => (entityId ? [{ entityType: "CONTENEDOR" as const, entityId }] : [])),
  ];
  return [...company, ...filterDocsForRefs(docs, refs)];
}

export async function checkDispatchGates(
  input: Combination & { tripId: string; serviceType: { code: string; name: string }; now: Date },
): Promise<{ ok: false; message: string } | { ok: true; maintenanceExempt: boolean; unverifiedNotice: string }> {
  const { tenantId, tripId, serviceType, vehicle, equipment, driver, now } = input;
  const db = getDb();
  const blocked = (message: string) => ({ ok: false as const, message });

  const unavailable = unavailableNames(vehicle, equipment, driver, { vehicle: vehicle.code, equipment: equipment?.code ?? null, driver: driver.code });
  if (unavailable.length > 0) return blocked(`No disponible: ${unavailable.join(", ")}.`);

  if (!isDriverAuthorized(driver.authorizations, serviceType.code)) {
    return blocked(`El conductor ${driver.code} no está autorizado para el servicio "${serviceType.name}".`);
  }

  const assetKeys = [
    `VEHICULO:${vehicle.code}`,
    ...(equipment ? [`EQUIPO:${equipment.code}`] : []),
    `CONDUCTOR:${driver.code}`,
  ];
  const exceptionCandidates = await db.complianceException.findMany({
    where: {
      tenantId,
      revokedAt: null,
      OR: [
        { scope: "TRIP", targetKey: tripId },
        { scope: "ASSET", targetKey: { in: assetKeys } },
      ],
    },
    select: { gate: true, scope: true, targetKey: true, expiresAt: true, revokedAt: true },
  });
  const targetKeys = { tripId, assetKeys };
  const maintenanceExempt = hasActiveException(exceptionCandidates, "MAINTENANCE", targetKeys, now);
  const complianceExempt = hasActiveException(exceptionCandidates, "COMPLIANCE", targetKeys, now);

  // Guarda determinista: un activo con orden abierta bloqueante no puede asignarse.
  if (!maintenanceExempt) {
    const blockingCodes = await findBlockingOrderCodes(tenantId, vehicle.code, equipment?.code);
    if (blockingCodes.length > 0) {
      return blocked(`Mantenimiento bloqueante abierto para ${blockingCodes.join(", ")}. Cierre la orden o registre una excepción aprobada.`);
    }
  }

  // Guarda determinista: documentos de cumplimiento bloqueantes vencidos/suspendidos
  // /rechazados impiden la asignación, salvo excepción aprobada vigente. Los que siguen sin
  // verificar solo avisan (D5). Los de la empresa, el cliente y el contenedor no son de un activo:
  // solo los levanta una excepción del viaje (ADR-087).
  const tripComplianceExempt = hasActiveException(exceptionCandidates, "COMPLIANCE", { tripId, assetKeys: [] }, now);
  const complianceDocs = [
    ...(complianceExempt ? [] : await findUnitDocuments(tenantId, vehicle, equipment, driver)),
    ...(tripComplianceExempt ? [] : await findTripDocuments(tenantId, tripId)),
  ];
  let unverifiedNotice = "";
  const blockingCompliance = blockingDocumentsNow(complianceDocs, now);
  if (blockingCompliance.length > 0) {
    const names = blockingCompliance.map((doc) => `${doc.name} (${doc.entityId})`).join(", ");
    const tripOnly = blockingCompliance.some((doc) => TRIP_DOCUMENT_TYPES.some((type) => type === doc.entityType))
      ? " Los de la empresa, el cliente o el contenedor solo admiten una excepción del viaje."
      : "";
    return blocked(`Documentos de cumplimiento bloqueantes: ${names}. Renuévelos o registre una excepción aprobada.${tripOnly}`);
  }
  const unverified = unverifiedDocumentsNow(complianceDocs, now);
  if (unverified.length > 0) {
    unverifiedNotice = ` Aviso: documentos sin verificar: ${unverified.map((doc) => `${doc.name} (${doc.entityId})`).join(", ")}.`;
  }

  if (!complianceExempt) {
    // Reglas de la empresa (ADR-086): lo que falta avisa; solo impide asignar si la regla dice «bloquea».
    const missing = await findMissingForUnits(
      tenantId,
      await getRulesInForce(tenantId, now),
      [
        { entityType: "CONDUCTOR", code: driver.code },
        { entityType: "VEHICULO", code: vehicle.code, plate: vehicle.plate },
        ...(equipment ? [{ entityType: "EQUIPO" as const, code: equipment.code }] : []),
      ],
      now,
    );
    const required = missing.filter(({ rule }) => rule.blocks);
    if (required.length > 0) {
      return blocked(`Faltan documentos vigentes que una regla de su empresa exige: ${missingNames(required)}. Regístrelos y verifíquelos, o registre una excepción aprobada.`);
    }
    if (missing.length > 0) unverifiedNotice += ` Aviso: faltan documentos exigidos: ${missingNames(missing)}.`;
  }

  // Carga peligrosa enlazada al viaje: sin la aprobación de la orden no se asigna. No admite excepción.
  const pendingHazmat = await db.hazmatShipment.findMany({
    where: { tenantId, tripId, approvedAt: null, status: { notIn: ["CANCELADA", "EXPEDIENTE_CERRADO"] } },
    select: { reference: true },
  });
  if (pendingHazmat.length > 0) {
    const references = pendingHazmat.map((order) => order.reference).join(", ");
    return blocked(`Carga peligrosa sin aprobar en este viaje: ${references}. Apruebe la orden antes de asignar.`);
  }

  // La aprobación vale para un conductor, un cabezal y una cisterna concretos; otros solo con excepción del viaje.
  if (!tripComplianceExempt) {
    const approved = await db.hazmatShipment.findMany({
      where: { tenantId, tripId, approvedAt: { not: null }, status: { notIn: ["CANCELADA", "EXPEDIENTE_CERRADO"] } },
      select: { reference: true, driverCode: true, vehicleCode: true, tankCode: true },
    });
    const differences = approved.flatMap((order) =>
      hazmatCrewMismatches(order, { driver, vehicle, equipment }).map((difference) => `${order.reference}: ${difference}`),
    );
    if (differences.length > 0) {
      return blocked(
        `La carga peligrosa de este viaje se aprobó con otros recursos (${differences.join("; ")}). Use los aprobados, corrija la orden y apruébela de nuevo, o registre una excepción aprobada del viaje.`,
      );
    }
  }

  // Capacidad y compatibilidad (ADR-086): solo avisan. El peso se consulta únicamente si alguna unidad declara capacidad.
  const cargoKg = vehicle.capacityKg || equipment?.capacityKg ? await findCargoKg(tenantId, tripId) : null;
  for (const warning of fleetWarnings({ vehicle, equipment, cargoKg })) unverifiedNotice += ` Aviso: ${warning}`;

  return { ok: true, maintenanceExempt, unverifiedNotice };
}

async function findCargoKg(tenantId: string, tripId: string): Promise<number | null> {
  const db = getDb();
  const [containers, shipments] = await Promise.all([
    db.container.findMany({
      where: { tenantId, tripId, status: { not: "CANCELADO" } },
      select: { weightKg: true, tareKg: true, grossWeightKg: true, vgmKg: true },
    }),
    db.hazmatShipment.findMany({ where: { tenantId, tripId, status: { not: "CANCELADA" } }, select: { quantity: true, unit: true } }),
  ]);
  return knownCargoKg(containers, shipments);
}

/**
 * DB-06: lo leído antes de la transacción pudo cambiar (baja del activo o una orden de taller nueva). Se bloquean los
 * recursos en orden fijo (vehículo -> equipo -> conductor, con el viaje ya bloqueado) y manda lo de ahora.
 */
export async function lockAndRecheckResources(
  tx: Prisma.TransactionClient,
  input: Combination & { maintenanceExempt: boolean },
): Promise<{ kind: "unavailable"; names: string } | { kind: "maintenance"; codes: string } | null> {
  const { tenantId, vehicle, equipment, driver } = input;
  await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${vehicle.id}::uuid FOR UPDATE`;
  if (equipment) await tx.$queryRaw`SELECT id FROM equipment WHERE id = ${equipment.id}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM drivers WHERE id = ${driver.id}::uuid FOR UPDATE`;

  const [vehicleNow, equipmentNow, driverNow] = await Promise.all([
    tx.vehicle.findFirst({ where: { id: vehicle.id, tenantId }, select: { code: true, status: true } }),
    equipment ? tx.equipment.findFirst({ where: { id: equipment.id, tenantId }, select: { code: true, status: true } }) : null,
    tx.driver.findFirst({ where: { id: driver.id, tenantId }, select: { code: true, status: true } }),
  ]);
  const gone = unavailableNames(vehicleNow, equipmentNow, driverNow, { vehicle: vehicle.code, equipment: equipment?.code ?? null, driver: driver.code });
  if (gone.length > 0) return { kind: "unavailable", names: gone.join(", ") };
  if (!input.maintenanceExempt) {
    const blocking = await findBlockingOrderCodes(tenantId, vehicle.code, equipment?.code, tx);
    if (blocking.length > 0) return { kind: "maintenance", codes: blocking.join(", ") };
  }
  return null;
}
