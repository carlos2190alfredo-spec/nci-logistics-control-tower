import type { TenantRole } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/domain/tenant-permissions";
import { isModuleEnabled } from "@/lib/server/modules";
import { containerStatusLabel } from "@/lib/ui/containers";
import { tripStatusLabel } from "@/lib/ui/status";
import { escapeLikePattern } from "@/lib/server/like";

export { escapeLikePattern };

/**
 * Búsqueda global del centro de control (ADR-056). El tenant y el rol llegan de la sesión verificada en
 * servidor (`requireTenantPermission`), nunca del navegador; cada consulta lleva `tenantId` en el `where`
 * y cada categoría se consulta solo si el rol tiene el permiso que ya protege su pantalla.
 */
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 60;
export const SEARCH_HITS_PER_KIND = 5;

export type SearchHitKind = "trip" | "container" | "customer" | "vehicle" | "equipment" | "driver";

export type SearchHit = {
  kind: SearchHitKind;
  id: string;
  title: string;
  subtitle: string;
  href: string;
};

export type SearchViewer = { tenantId: string; tenantSlug: string; role: TenantRole };

/** Texto de búsqueda válido o `null`: recorta, colapsa espacios y exige entre 2 y 60 caracteres. */
export function normalizeSearchQuery(raw: string | null | undefined): string | null {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (text.length < SEARCH_MIN_LENGTH || text.length > SEARCH_MAX_LENGTH) return null;
  return text;
}

export async function searchTenantRecords(viewer: SearchViewer, rawQuery: string | null | undefined): Promise<SearchHit[]> {
  const q = normalizeSearchQuery(rawQuery);
  if (!q) return [];
  const db = getDb();
  const base = `/t/${viewer.tenantSlug}`;
  const contains = { contains: escapeLikePattern(q), mode: "insensitive" as const };
  const take = SEARCH_HITS_PER_KIND;
  const tenantId = viewer.tenantId;
  const can = (permission: Parameters<typeof hasPermission>[1]) => hasPermission(viewer.role, permission);

  // Contenedores: además del permiso, el módulo encendido y dentro del plan (ADR-084).
  const seeContainers = can("tenant.containers.view") && (await isModuleEnabled(tenantId, "containers"));

  const [trips, containers, customers, vehicles, equipment, drivers] = await Promise.all([
    can("tenant.view")
      ? db.trip.findMany({
          where: { tenantId, OR: [{ reference: contains }, { origin: contains }, { destination: contains }] },
          select: { id: true, reference: true, status: true, origin: true, destination: true, customerAccount: { select: { name: true } } },
          orderBy: { scheduledAt: "desc" },
          take,
        })
      : [],
    seeContainers
      ? db.container.findMany({
          where: {
            tenantId,
            OR: [{ reference: contains }, { containerNumber: contains }, { booking: contains }, { billOfLading: contains }, { sealNumber: contains }],
          },
          select: { id: true, reference: true, containerNumber: true, booking: true, status: true },
          orderBy: { createdAt: "desc" },
          take,
        })
      : [],
    can("tenant.catalogs.view")
      ? db.customerAccount.findMany({
          where: { tenantId, OR: [{ name: contains }, { code: contains }, { taxId: contains }] },
          select: { id: true, name: true, code: true },
          orderBy: { name: "asc" },
          take,
        })
      : [],
    can("tenant.catalogs.view")
      ? db.vehicle.findMany({
          where: { tenantId, OR: [{ code: contains }, { plate: contains }] },
          select: { id: true, code: true, plate: true, type: true },
          orderBy: { code: "asc" },
          take,
        })
      : [],
    can("tenant.catalogs.view")
      ? db.equipment.findMany({
          where: { tenantId, OR: [{ code: contains }, { plate: contains }] },
          select: { id: true, code: true, type: true, plate: true },
          orderBy: { code: "asc" },
          take,
        })
      : [],
    can("tenant.drivers.manage")
      ? db.driver.findMany({
          where: { tenantId, OR: [{ name: contains }, { code: contains }] },
          select: { id: true, name: true, code: true },
          orderBy: { name: "asc" },
          take,
        })
      : [],
  ]);

  const query = encodeURIComponent(q);
  return [
    ...trips.map((trip): SearchHit => ({
      kind: "trip",
      id: trip.id,
      title: trip.reference,
      subtitle: `${tripStatusLabel[trip.status]} · ${trip.customerAccount.name} · ${trip.origin} → ${trip.destination}`,
      // La ficha sirve igual para un viaje abierto, cerrado o cancelado.
      href: `${base}/trips/${trip.id}`,
    })),
    ...containers.map((c): SearchHit => ({
      kind: "container",
      id: c.id,
      title: c.containerNumber ? `${c.reference} · ${c.containerNumber}` : c.reference,
      subtitle: `Contenedor · ${containerStatusLabel[c.status]}${c.booking ? ` · Booking ${c.booking}` : ""}`,
      href: `${base}/containers/${c.id}`,
    })),
    ...customers.map((c): SearchHit => ({ kind: "customer", id: c.id, title: c.name, subtitle: `Cliente · ${c.code}`, href: `${base}/customers?q=${query}` })),
    ...vehicles.map((v): SearchHit => ({ kind: "vehicle", id: v.id, title: `${v.code} · ${v.plate}`, subtitle: `Vehículo · ${v.type}`, href: `${base}/fleet?vista=vehiculos&q=${query}` })),
    ...equipment.map((e): SearchHit => ({ kind: "equipment", id: e.id, title: e.plate ? `${e.code} · ${e.plate}` : e.code, subtitle: `Equipo · ${e.type}`, href: `${base}/fleet?vista=equipos&q=${query}` })),
    ...drivers.map((d): SearchHit => ({ kind: "driver", id: d.id, title: d.name, subtitle: `Conductor · ${d.code}`, href: `${base}/admin/drivers?q=${query}` })),
  ];
}
