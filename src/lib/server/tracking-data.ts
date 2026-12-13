import type { TripStatus } from "@/generated/prisma";
import { customerVisibleStatus } from "@/lib/domain/state-machine";
import { publicTimeline, TRACKING_TOKEN_PATTERN, trackingLinkState, type PublicTimelineEntry } from "@/lib/domain/tracking";
import { hashToken } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { getEnabledModules } from "@/lib/server/modules";

/**
 * Lectura del seguimiento. Dos consumidores con exposición muy distinta:
 * - `getPublicTracking`: SIN sesión (quien abre el enlace). Devuelve lo mínimo; todo fallo es el mismo `null`
 *   para no revelar si un token existió, venció o fue revocado.
 * - `getTripTrackingLinks`: operaciones, filtrado por el tenant de la sesión; nunca incluye el token (no se guarda).
 */

export type PublicTracking = {
  tenantName: string;
  reference: string;
  origin: string;
  destination: string;
  statusLabel: string;
  isFinal: boolean;
  isCancelled: boolean;
  eta: Date | null;
  timeline: PublicTimelineEntry[];
};

const FINAL_STATUSES: readonly TripStatus[] = ["DELIVERED", "EVIDENCE_PENDING", "EVIDENCE_SUBMITTED", "EVIDENCE_APPROVED", "CLOSED"];
const VIEW_TOUCH_MS = 5 * 60 * 1000;

export async function getPublicTracking(token: string, now: Date = new Date()): Promise<PublicTracking | null> {
  if (!TRACKING_TOKEN_PATTERN.test(token)) return null;
  const db = getDb();
  const link = await db.trackingLink.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      tenantId: true,
      expiresAt: true,
      revokedAt: true,
      lastViewedAt: true,
      tenant: { select: { name: true, status: true } },
      trip: {
        select: {
          reference: true,
          origin: true,
          destination: true,
          status: true,
          eta: true,
          events: { select: { fromStatus: true, toStatus: true, createdAt: true, visibleToCustomer: true }, orderBy: { createdAt: "asc" } },
        },
      },
    },
  });
  if (!link || trackingLinkState(link, now) !== "ACTIVE") return null;
  if (link.tenant.status !== "ACTIVE") return null;
  // Si la empresa apaga el módulo, los enlaces dejan de servir de inmediato (se conservan los datos).
  if (!(await getEnabledModules(link.tenantId)).includes("tracking")) return null;

  if (!link.lastViewedAt || now.getTime() - link.lastViewedAt.getTime() > VIEW_TOUCH_MS) {
    await db.trackingLink.update({ where: { id: link.id }, data: { lastViewedAt: now } }).catch(() => undefined);
  }

  return {
    tenantName: link.tenant.name,
    reference: link.trip.reference,
    origin: link.trip.origin,
    destination: link.trip.destination,
    statusLabel: customerVisibleStatus[link.trip.status],
    isFinal: FINAL_STATUSES.includes(link.trip.status),
    isCancelled: link.trip.status === "CANCELLED",
    eta: link.trip.eta,
    timeline: publicTimeline(link.trip.events, (status) => customerVisibleStatus[status]),
  };
}

export type TripTrackingLinkRow = {
  id: string;
  recipientEmail: string | null;
  expiresAt: Date;
  lastViewedAt: Date | null;
  createdAt: Date;
};

/** Enlaces vigentes de un viaje (para operaciones). Siempre acotado por el tenant. */
export async function getTripTrackingLinks(tenantId: string, tripIds: string[]): Promise<Map<string, TripTrackingLinkRow[]>> {
  const byTrip = new Map<string, TripTrackingLinkRow[]>();
  if (tripIds.length === 0) return byTrip;
  const rows = await getDb().trackingLink.findMany({
    where: { tenantId, tripId: { in: tripIds }, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, tripId: true, recipientEmail: true, expiresAt: true, lastViewedAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  for (const { tripId, ...row } of rows) {
    const list = byTrip.get(tripId) ?? [];
    list.push(row);
    byTrip.set(tripId, list);
  }
  return byTrip;
}
