import type { TenantRole } from "@/generated/prisma";
import { getDb } from "@/lib/server/db";
import { hasPermission } from "@/lib/server/tenant-permissions";
import { tripStatusLabel } from "@/lib/ui/status";

/**
 * Búsqueda global del centro de control (ADR-056). El tenant y el rol llegan de la sesión verificada en
 * servidor (`requireTenantPermission`), nunca del navegador; cada consulta lleva `tenantId` en el `where`
 * y cada categoría se consulta solo si el rol tiene el permiso que ya protege su pantalla.
 */
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 60;
export const SEARCH_HITS_PER_KIND = 5;

export type SearchHitKind = "trip" | "customer" | "vehicle" | "equipment" | "driver";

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

/**
 * Prisma pasa `contains` a un `LIKE`/`ILIKE` sin escapar: «%» y «_» del usuario actuarían como comodines
 * (buscar «%%» devolvía todo). Se escapan junto con la barra invertida, el carácter de escape de PostgreSQL.
 */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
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

  const [trips, customers, vehicles, equipment, drivers] = await Promise.all([
    can("tenant.view")
      ? db.trip.findMany({
          where: { tenantId, OR: [{ reference: contains }, { origin: contains }, { destination: contains }] },
          select: { id: true, reference: true, status: true, origin: true, destination: true, customerAccount: { select: { name: true } } },
          orderBy: { scheduledAt: "desc" },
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
          where: { tenantId, code: contains },
          select: { id: true, code: true, type: true },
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
      // Los viajes cerrados o cancelados ya no están en «Viajes activos»: su lugar es el historial.
      href: trip.status === "CLOSED" || trip.status === "CANCELLED" ? `${base}/history?q=${encodeURIComponent(trip.reference)}` : `${base}/trips?viaje=${trip.id}#trip-${trip.id}`,
    })),
    ...customers.map((c): SearchHit => ({ kind: "customer", id: c.id, title: c.name, subtitle: `Cliente · ${c.code}`, href: `${base}/customers?q=${query}` })),
    ...vehicles.map((v): SearchHit => ({ kind: "vehicle", id: v.id, title: `${v.code} · ${v.plate}`, subtitle: `Vehículo · ${v.type}`, href: `${base}/fleet?vista=vehiculos&q=${query}` })),
    ...equipment.map((e): SearchHit => ({ kind: "equipment", id: e.id, title: e.code, subtitle: `Equipo · ${e.type}`, href: `${base}/fleet?vista=equipos&q=${query}` })),
    ...drivers.map((d): SearchHit => ({ kind: "driver", id: d.id, title: d.name, subtitle: `Conductor · ${d.code}`, href: `${base}/admin/drivers?q=${query}` })),
  ];
}
