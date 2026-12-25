"use server";

import { toRecordId } from "@/lib/ids";
import { actionError, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/server/audit";
import { requireTenantRole } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { createRouteProvider } from "@/lib/routes";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import type { RoutePoint, RouteStop } from "@/lib/routes";

export async function calculateRouteEstimateAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const tripId = toRecordId(formData.get("tripId"));
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER",
  ]);

  const db = getDb();

  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId: tenant.id },
    include: { stops: { orderBy: { sequence: "asc" } } },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");

  if (trip.stops.length < 2) {
    return idleActionResult;
  }

  const stopsWithCoords = trip.stops.filter((s) => s.latitude != null && s.longitude != null);
  if (stopsWithCoords.length < 2) {
    return idleActionResult;
  }

  const origin: RoutePoint = {
    latitude: stopsWithCoords[0].latitude!,
    longitude: stopsWithCoords[0].longitude!,
    label: stopsWithCoords[0].label ?? stopsWithCoords[0].addressText,
  };
  const destination: RoutePoint = {
    latitude: stopsWithCoords[stopsWithCoords.length - 1].latitude!,
    longitude: stopsWithCoords[stopsWithCoords.length - 1].longitude!,
    label: stopsWithCoords[stopsWithCoords.length - 1].label ?? stopsWithCoords[stopsWithCoords.length - 1].addressText,
  };

  const waypoints: RouteStop[] = stopsWithCoords.slice(1, -1).map((s) => ({
    id: s.id,
    sequence: s.sequence,
    type: s.type as RouteStop["type"],
    point: { latitude: s.latitude!, longitude: s.longitude!, label: s.label ?? undefined },
  }));

  const request = {
    tenantId: tenant.id,
    tripId: trip.id,
    origin,
    destination,
    waypoints,
    departureTime: trip.scheduledAt,
  };
  const provider = createRouteProvider();
  const providerRequestHash = provider.requestHash(request);

  // INT-10: lo ya calculado no se vuelve a pedir; Google cobra cada llamada.
  const existing = await db.tripRouteEstimate.findFirst({
    where: { tenantId: tenant.id, tripId: trip.id, providerRequestHash, status: "ESTIMATED" },
    select: { id: true },
  });
  if (existing) return idleActionResult;

  if (provider.name === "GOOGLE_ROUTES") {
    const limits = [
      await enforceRateLimit({ scope: "cost.routes.user", key: `${tenant.id}:${user.id}`, limit: 10, windowSeconds: 600 }),
      await enforceRateLimit({ scope: "cost.routes.day", key: tenant.id, limit: 200, windowSeconds: 86_400 }),
    ];
    if (limits.some((outcome) => !outcome.allowed)) {
      await db.tripRouteEstimate.create({
        data: {
          tenantId: tenant.id, tripId: trip.id, provider: provider.name, status: "FAILED", providerRequestHash,
          errorCode: "RATE_LIMITED", safeErrorMessage: "Se alcanzó el límite de estimaciones. Intente más tarde.",
        },
      });
      revalidatePath(`/t/${tenantSlug}`);
      return idleActionResult;
    }
  }

  const result = await provider.estimate(request);

  await db.$transaction(async (tx) => {
    const estimate = await tx.tripRouteEstimate.create({
      data: {
        tenantId: tenant.id,
        tripId: trip.id,
        provider: result.provider,
        status: result.status === "ESTIMATED" ? "ESTIMATED" : result.status === "FAILED" ? "FAILED" : "NOT_REQUESTED",
        distanceMeters: result.distanceMeters,
        durationSeconds: result.durationSeconds,
        trafficDurationSeconds: result.trafficDurationSeconds,
        staticDurationSeconds: result.staticDurationSeconds,
        routeSummary: result.routeSummary,
        polylineEncoded: result.polylineEncoded,
        providerRequestHash: result.providerRequestHash,
        errorCode: result.errorCode,
        safeErrorMessage: result.safeErrorMessage,
        calculatedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    if (result.legs.length > 0) {
      await tx.tripStopEstimate.createMany({
        data: result.legs.map((leg) => ({
          tenantId: tenant.id,
          tripId: trip.id,
          stopId: leg.stopId,
          estimatedArrivalAt: leg.estimatedArrivalAt,
          legDistanceMeters: leg.distanceMeters,
          legDurationSeconds: leg.durationSeconds,
          legTrafficDurationSeconds: leg.trafficDurationSeconds,
          sequence: leg.sequence,
        })),
      });
    }

    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "route.estimate.calculated",
      entity: "TripRouteEstimate",
      entityId: estimate.id,
      after: { provider: result.provider, status: result.status, distanceMeters: result.distanceMeters },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}`);
  return idleActionResult;
}

export async function saveTripStopsAction(formData: FormData) {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const tripId = String(formData.get("tripId") ?? "");
  const stopsJson = String(formData.get("stops") ?? "[]");
  const { user, tenant, membership } = await requireTenantRole(tenantSlug, [
    "TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER",
  ]);

  const db = getDb();

  const trip = await db.trip.findFirstOrThrow({
    where: { id: tripId, tenantId: tenant.id },
  });

  let stops: Array<{
    type: string;
    sequence: number;
    label?: string;
    addressText: string;
    latitude?: number;
    longitude?: number;
    placeId?: string;
    contactName?: string;
    contactPhone?: string;
    instructions?: string;
    timeWindowStart?: string;
    timeWindowEnd?: string;
  }>;

  try {
    stops = JSON.parse(stopsJson);
  } catch {
    return;
  }

  if (!Array.isArray(stops) || stops.length === 0) {
    return;
  }

  const validTypes = ["START", "PICKUP", "DELIVERY", "RETURN", "OTHER"];
  for (const s of stops) {
    if (!validTypes.includes(s.type)) return;
    if (!s.addressText) return;
    if (s.latitude != null && (s.latitude < -90 || s.latitude > 90)) return;
    if (s.longitude != null && (s.longitude < -180 || s.longitude > 180)) return;
  }

  // DB-14: reemplazo entero o nada, y un guardado a la vez por viaje.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM trips WHERE id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR NO KEY UPDATE`;
    await tx.tripStop.deleteMany({ where: { tenantId: tenant.id, tripId: trip.id } });
    await tx.tripStop.createMany({
      data: stops.map((s, i) => ({
        tenantId: tenant.id,
        tripId: trip.id,
        type: s.type as "START" | "PICKUP" | "DELIVERY" | "RETURN" | "OTHER",
        sequence: s.sequence ?? i,
        label: s.label,
        addressText: s.addressText,
        latitude: s.latitude,
        longitude: s.longitude,
        placeId: s.placeId,
        contactName: s.contactName,
        contactPhone: s.contactPhone,
        instructions: s.instructions,
        timeWindowStart: s.timeWindowStart ? new Date(s.timeWindowStart) : undefined,
        timeWindowEnd: s.timeWindowEnd ? new Date(s.timeWindowEnd) : undefined,
      })),
    });
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.stops.saved",
      entity: "Trip",
      entityId: trip.id,
      after: { stopCount: stops.length },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}`);
}
