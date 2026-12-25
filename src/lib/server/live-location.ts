/**
 * Ubicación en vivo del conductor (ADR-073). Un solo lugar recibe los puntos, venga de la pantalla del conductor
 * o de Traccar Client: la empresa y el conductor salen de la sesión o del código del teléfono, y el viaje lo
 * decide el servidor. Nada de lo que mande el teléfono elige a quién pertenece un punto.
 *
 * SIN "use server": estas funciones reciben identificadores ya verificados; publicarlas sería un agujero.
 */
import type { Prisma, TripStatus } from "@/generated/prisma";
import {
  hasActiveLiveConsent,
  LIVE_LOCATION_ACTIVE_STATUSES,
  LIVE_LOCATION_CONSENT_VERSION,
  LIVE_LOCATION_MIN_SPACING_MS,
  liveLocationRetentionCutoff,
  normalizeLivePoint,
  type LivePointInput,
} from "@/lib/domain/live-location";
import { createOpaqueToken, hashToken } from "@/lib/server/crypto";
import { getDb } from "@/lib/server/db";
import { getEnabledModules } from "@/lib/server/modules";

/** Holgura entre el reloj del teléfono y el del servidor al comparar con el consentimiento o el inicio del viaje. */
const CLOCK_SKEW_MS = 60 * 1000;
const activeStatuses = [...LIVE_LOCATION_ACTIVE_STATUSES];

export type LiveSource = "APP" | "DEVICE";

export type RecordOutcome =
  | { stored: true }
  | { stored: false; reason: "UNAVAILABLE" | "INVALID_POINT" | "NOT_DRIVER" | "NO_CONSENT" | "PAUSED" | "NO_ACTIVE_TRIP" | "TOO_SOON" };

export async function recordLivePoint(input: {
  tenantId: string;
  userId: string;
  point: LivePointInput;
  source: LiveSource;
  now?: Date;
}): Promise<RecordOutcome> {
  const { tenantId, userId, source } = input;
  const discard = (reason: Extract<RecordOutcome, { stored: false }>["reason"]): RecordOutcome => ({ stored: false, reason });

  if (!(await getEnabledModules(tenantId)).includes("live_position")) return discard("UNAVAILABLE");
  const point = normalizeLivePoint(input.point, input.now ?? new Date());
  if (!point) return discard("INVALID_POINT");

  const db = getDb();
  const [membership, driver] = await Promise.all([
    db.tenantMembership.findFirst({
      where: { tenantId, userId, active: true, role: "DRIVER", tenant: { status: "ACTIVE" }, user: { active: true } },
      select: { id: true },
    }),
    db.driver.findFirst({ where: { tenantId, userId }, select: { id: true } }),
  ]);
  if (!membership || !driver) return discard("NOT_DRIVER");

  return db.$transaction(async (tx) => {
    // FOR SHARE: si el conductor está retirando o pausando, se espera a que termine y se vuelve a mirar.
    const consent = await tx.$queryRaw<{ accepted_at: Date; paused_at: Date | null; resumed_at: Date | null }[]>`
      SELECT accepted_at, paused_at, resumed_at FROM driver_live_location_consents
      WHERE tenant_id = ${tenantId}::uuid AND user_id = ${userId}::uuid
        AND revoked_at IS NULL AND text_version = ${LIVE_LOCATION_CONSENT_VERSION}
      FOR SHARE`;
    const capturedAt = point.capturedAt.getTime();
    if (!consent[0] || capturedAt < consent[0].accepted_at.getTime() - CLOCK_SKEW_MS) return discard("NO_CONSENT");
    const { paused_at, resumed_at } = consent[0];
    if (paused_at || (resumed_at && capturedAt < resumed_at.getTime() - CLOCK_SKEW_MS)) return discard("PAUSED");

    const trips = await tx.trip.findMany({
      where: { tenantId, driverId: driver.id, status: { in: activeStatuses } },
      select: {
        id: true,
        events: { where: { toStatus: { in: activeStatuses } }, orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } },
        assignments: { where: { driverId: driver.id, active: true }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      },
    });
    // Lo que se capturó antes de que el viaje empezara (o antes de que se le asignara) no pertenece al viaje.
    const current = trips.filter((trip) => {
      const since = Math.max(trip.events[0]?.createdAt.getTime() ?? 0, trip.assignments[0]?.createdAt.getTime() ?? 0);
      return capturedAt >= since - CLOCK_SKEW_MS;
    });
    if (current.length === 0) return discard("NO_ACTIVE_TRIP");

    let created = 0;
    for (const trip of current) {
      const near = await tx.tripLivePosition.findFirst({
        where: {
          tenantId,
          tripId: trip.id,
          driverId: driver.id,
          capturedAt: {
            gt: new Date(capturedAt - LIVE_LOCATION_MIN_SPACING_MS),
            lt: new Date(capturedAt + LIVE_LOCATION_MIN_SPACING_MS),
          },
        },
        select: { id: true },
      });
      if (near) continue;
      const result = await tx.tripLivePosition.createMany({
        data: [{ tenantId, tripId: trip.id, driverId: driver.id, userId, source, ...point }],
        skipDuplicates: true,
      });
      created += result.count;
    }
    return created > 0 ? ({ stored: true } as const) : discard("TOO_SOON");
  });
}

/** Constancia de quien llama, en la misma transacción que el cambio: si falla, el cambio se revierte. */
type RecordInTx = (tx: Prisma.TransactionClient) => Promise<void>;

export async function acceptLiveConsent(tenantId: string, userId: string, record?: RecordInTx): Promise<void> {
  const now = new Date();
  await getDb().$transaction(async (tx) => {
    await tx.driverLiveLocationConsent.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: { tenantId, userId, textVersion: LIVE_LOCATION_CONSENT_VERSION, acceptedAt: now },
      update: { textVersion: LIVE_LOCATION_CONSENT_VERSION, acceptedAt: now, revokedAt: null, pausedAt: null, resumedAt: null },
    });
    await record?.(tx);
  });
}

/**
 * Pausa o reanuda el envío del conductor. `false` si no había un consentimiento vigente que pausar. Al pausar no se
 * pasa `record`: pausar no depende de que se pueda escribir la constancia.
 */
export async function setLiveSharingPaused(tenantId: string, userId: string, paused: boolean, record?: RecordInTx): Promise<boolean> {
  const now = new Date();
  return getDb().$transaction(async (tx) => {
    const result = await tx.driverLiveLocationConsent.updateMany({
      where: { tenantId, userId, revokedAt: null, pausedAt: paused ? null : { not: null } },
      data: paused ? { pausedAt: now } : { pausedAt: null, resumedAt: now },
    });
    if (result.count === 0) return false;
    await record?.(tx);
    return true;
  });
}

/** Retirar siempre se puede: borra las posiciones guardadas y el código del teléfono, solo en esta empresa. */
export async function withdrawLiveConsent(tenantId: string, userId: string) {
  const db = getDb();
  return db.$transaction(async (tx) => {
    const revoked = await tx.driverLiveLocationConsent.updateMany({
      where: { tenantId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.driverLocationDevice.deleteMany({ where: { tenantId, userId } });
    const deleted = await tx.tripLivePosition.deleteMany({ where: { tenantId, userId } });
    return { withdrawn: revoked.count > 0, deletedPositions: deleted.count };
  });
}

/** Genera el código del teléfono (se muestra una sola vez). Sustituye al anterior. */
export async function createDeviceCode(tenantId: string, userId: string, record?: RecordInTx): Promise<string> {
  const code = createOpaqueToken();
  const data = { codeHash: hashToken(code), createdAt: new Date(), lastSeenAt: null };
  await getDb().$transaction(async (tx) => {
    await tx.driverLocationDevice.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: { tenantId, userId, ...data },
      update: data,
    });
    await record?.(tx);
  });
  return code;
}

export async function removeDeviceCode(tenantId: string, userId: string): Promise<boolean> {
  return (await getDb().driverLocationDevice.deleteMany({ where: { tenantId, userId } })).count > 0;
}

export async function resolveDeviceCode(code: string) {
  return getDb().driverLocationDevice.findUnique({
    where: { codeHash: hashToken(code) },
    select: { id: true, tenantId: true, userId: true },
  });
}

export async function touchDevice(deviceId: string): Promise<void> {
  await getDb().driverLocationDevice.updateMany({ where: { id: deviceId }, data: { lastSeenAt: new Date() } });
}

/** Lo que necesita la pantalla del propio conductor. */
export async function getDriverLiveState(tenantId: string, userId: string) {
  const db = getDb();
  const [consent, device, activeTrips] = await Promise.all([
    db.driverLiveLocationConsent.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { textVersion: true, revokedAt: true, pausedAt: true },
    }),
    db.driverLocationDevice.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
      select: { createdAt: true, lastSeenAt: true },
    }),
    db.trip.count({ where: { tenantId, driver: { userId }, status: { in: activeStatuses } } }),
  ]);
  return {
    consentAccepted: hasActiveLiveConsent(consent),
    /** Hay algo que retirar aunque el texto haya cambiado de versión. */
    consentOnFile: Boolean(consent && !consent.revokedAt),
    paused: Boolean(consent?.pausedAt),
    device,
    hasActiveTrip: activeTrips > 0,
  };
}

export const LIVE_TRAIL_POINTS = 20;
const BOARD_TRIPS = 200;

export type LiveBoardPoint = {
  id: string;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  source: string;
  capturedAt: Date;
};

export type LiveBoardRow = {
  tripId: string;
  reference: string;
  status: TripStatus;
  active: boolean;
  driverName: string;
  last: LiveBoardPoint | null;
  /** Los últimos puntos, del más reciente al más antiguo. */
  trail: LiveBoardPoint[];
};

/**
 * Viajes en curso y, aparte, los terminados que aún conservan puntos. Siempre del conductor que el viaje tiene
 * AHORA: al reasignar, la posición del anterior no se presenta como actual. Quien llama comprueba el permiso
 * `tenant.livePosition.view` y el módulo.
 */
export async function getLiveBoard(tenantId: string, now: Date = new Date()): Promise<LiveBoardRow[]> {
  const db = getDb();
  const cutoff = liveLocationRetentionCutoff(now);
  const points = await db.$queryRaw<
    (Omit<LiveBoardPoint, "accuracyM" | "capturedAt"> & { trip_id: string; driver_id: string; accuracy_m: number | null; captured_at: Date })[]
  >`
    SELECT id, trip_id, driver_id, latitude, longitude, accuracy_m, source, captured_at FROM (
      SELECT *, row_number() OVER (PARTITION BY trip_id, driver_id ORDER BY captured_at DESC) AS position
      FROM trip_live_positions
      WHERE tenant_id = ${tenantId}::uuid AND captured_at >= ${cutoff}
    ) recent
    WHERE position <= ${LIVE_TRAIL_POINTS}
    ORDER BY captured_at DESC`;

  const trails = new Map<string, LiveBoardPoint[]>();
  for (const { trip_id, driver_id, accuracy_m, captured_at, ...row } of points) {
    const key = `${trip_id}:${driver_id}`;
    const trail = trails.get(key) ?? [];
    trail.push({ ...row, accuracyM: accuracy_m, capturedAt: captured_at });
    trails.set(key, trail);
  }

  const select = { id: true, reference: true, status: true, driverId: true, driver: { select: { name: true } } } as const;
  const [active, finished] = await Promise.all([
    db.trip.findMany({
      where: { tenantId, driverId: { not: null }, status: { in: activeStatuses } },
      select,
      orderBy: { scheduledAt: "asc" },
      take: BOARD_TRIPS,
    }),
    points.length
      ? db.trip.findMany({
          where: { tenantId, id: { in: [...new Set(points.map((point) => point.trip_id))] }, status: { notIn: activeStatuses } },
          select,
          orderBy: { updatedAt: "desc" },
          take: BOARD_TRIPS,
        })
      : [],
  ]);

  const toRow = (trip: (typeof active)[number], isActive: boolean): LiveBoardRow => {
    const trail = trails.get(`${trip.id}:${trip.driverId}`) ?? [];
    return {
      tripId: trip.id,
      reference: trip.reference,
      status: trip.status,
      active: isActive,
      driverName: trip.driver?.name ?? "Sin conductor",
      last: trail[0] ?? null,
      trail,
    };
  };
  return [
    ...active.map((trip) => toRow(trip, true)),
    ...finished.map((trip) => toRow(trip, false)).filter((row) => row.last),
  ];
}
