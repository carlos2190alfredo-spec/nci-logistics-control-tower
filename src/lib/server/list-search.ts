/**
 * Qué campos mira el buscador de cada lista. Cada función devuelve solo el `OR`: quien consulta pone al lado el
 * `tenantId` de la sesión verificada. El texto se toma literal (sin comodines de LIKE).
 */
import type { Prisma } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { escapeLikePattern } from "@/lib/server/like";

const like = (text: string) => ({ contains: escapeLikePattern(text), mode: "insensitive" as const });

/** Número de contenedor y booking escritos en la solicitud (JSON). */
const cargoMatches = (text: string): Prisma.ServiceRequestWhereInput[] => [
  { cargoDetails: { path: ["container", "number"], string_contains: escapeLikePattern(text), mode: "insensitive" } },
  { cargoDetails: { path: ["container", "bookingReference"], string_contains: escapeLikePattern(text), mode: "insensitive" } },
];

export function tripSearchWhere(text: string): Prisma.TripWhereInput {
  const contains = like(text);
  return {
    OR: [
      { reference: contains },
      { origin: contains },
      { destination: contains },
      { customerAccount: { name: contains } },
      { driver: { is: { name: contains } } },
      { vehicle: { is: { OR: [{ code: contains }, { plate: contains }] } } },
      { equipment: { is: { OR: [{ code: contains }, { plate: contains }] } } },
      { serviceRequest: { is: { OR: cargoMatches(text) } } },
    ],
  };
}

export function requestSearchWhere(text: string): Prisma.ServiceRequestWhereInput {
  const contains = like(text);
  return {
    OR: [{ reference: contains }, { origin: contains }, { destination: contains }, { customerAccount: { name: contains } }, ...cargoMatches(text)],
  };
}

/** Contenedores y carga peligrosa guardan el id del cliente sin relación: su nombre se resuelve antes. */
async function customerIdsNamed(tenantId: string, text: string): Promise<string[]> {
  const rows = await getDb().customerAccount.findMany({ where: { tenantId, name: like(text) }, select: { id: true }, take: 500 });
  return rows.map((row) => row.id);
}

export async function containerSearchWhere(tenantId: string, text: string): Promise<Prisma.ContainerWhereInput> {
  const contains = like(text);
  return {
    OR: [
      { reference: contains },
      { containerNumber: contains },
      { booking: contains },
      { billOfLading: contains },
      { sealNumber: contains },
      { shippingLine: contains },
      { terminal: contains },
      { customerAccountId: { in: await customerIdsNamed(tenantId, text) } },
    ],
  };
}

export async function hazmatSearchWhere(tenantId: string, text: string): Promise<Prisma.HazmatShipmentWhereInput> {
  const contains = like(text);
  return {
    OR: [
      { reference: contains },
      { productName: contains },
      { unNumber: contains },
      { driverCode: contains },
      { vehicleCode: contains },
      { tankCode: contains },
      { customerAccountId: { in: await customerIdsNamed(tenantId, text) } },
    ],
  };
}

export function maintenanceSearchWhere(text: string): Prisma.MaintenanceOrderWhereInput {
  const contains = like(text);
  return { OR: [{ assetCode: contains }, { description: contains }, { provider: contains }] };
}

export function complianceSearchWhere(text: string): Prisma.ComplianceDocumentWhereInput {
  const contains = like(text);
  return {
    OR: [{ entityId: contains }, { documentType: contains }, { name: contains }, { number: contains }, { holder: contains }],
  };
}
