"use server";

import { toRecordId } from "@/lib/ids";
import { CORRECTABLE_TRIP_STATUSES } from "@/lib/domain/trip-correction";
import { formatCoordinates } from "@/lib/domain/map-location";
import { parseTripStops } from "@/lib/domain/trip-stops";
import { actionError, actionOk, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { createRouteProvider } from "@/lib/routes";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import type { RoutePoint, RouteStop } from "@/lib/routes";

export async function calculateRouteEstimateAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const tripId = toRecordId(formData.get("tripId"));
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.routes.manage");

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
  // ADR-058: a una empresa real nunca se le calcula ni guarda una estimación simulada.
  if (!tenant.isDemo && provider.name !== "GOOGLE_ROUTES") return actionError("La estimación de ruta no está disponible.");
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

/**
 * Reemplaza las paradas del viaje por la lista recibida, solo antes de que salga. Los horarios no se piden en pantalla:
 * se conservan de la parada que ya existía. Las coordenadas salen de «Ubicación exacta» (ADR-086); las que ya estaban y
 * no se tocaron solo se conservan si la dirección no cambió.
 */
export async function saveTripStopsAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const tripId = toRecordId(formData.get("tripId"));
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.routes.manage");

  const input = parseTripStops(formData.get("stops"));
  if (!input.ok) return actionError(input.message);

  // DB-14: reemplazo entero o nada, y un guardado a la vez por viaje.
  const problem = await getDb().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM trips WHERE id = ${tripId}::uuid AND tenant_id = ${tenant.id}::uuid FOR NO KEY UPDATE`;
    const trip = await tx.trip.findFirst({
      where: { id: tripId, tenantId: tenant.id },
      select: { status: true, stops: { where: { tenantId: tenant.id }, orderBy: { sequence: "asc" } } },
    });
    if (!trip) return "El viaje no existe o no pertenece a esta empresa.";
    if (!CORRECTABLE_TRIP_STATUSES.includes(trip.status)) return "El viaje ya salió: sus paradas no se pueden cambiar.";

    const existing = new Map(trip.stops.map((stop) => [stop.id, stop]));
    const data = input.stops.map((stop, index) => {
      const previous = stop.id ? existing.get(stop.id) : undefined;
      // Cada parada se reutiliza una sola vez y conserva su id: la pantalla abierta la sigue reconociendo.
      if (previous) existing.delete(previous.id);
      const samePlace = previous?.addressText === stop.addressText ? previous : undefined;
      // El campo vuelve con las coordenadas guardadas: si nadie lo tocó, no manda sobre una dirección nueva.
      const untouched =
        stop.point === undefined ||
        (previous?.latitude != null && previous.longitude != null && stop.location === formatCoordinates(previous.latitude, previous.longitude));
      const point = untouched
        ? { latitude: samePlace?.latitude ?? null, longitude: samePlace?.longitude ?? null }
        : { latitude: stop.point?.latitude ?? null, longitude: stop.point?.longitude ?? null };
      const samePoint = point.latitude === samePlace?.latitude && point.longitude === samePlace?.longitude;
      return {
        ...(previous ? { id: previous.id } : {}),
        tenantId: tenant.id,
        tripId,
        type: stop.type,
        sequence: index + 1,
        label: stop.label,
        addressText: stop.addressText,
        contactName: stop.contactName,
        contactPhone: stop.contactPhone,
        instructions: stop.instructions,
        ...point,
        placeId: samePoint ? (samePlace?.placeId ?? null) : null,
        plannedArrivalAt: previous?.plannedArrivalAt ?? null,
        plannedDepartureAt: previous?.plannedDepartureAt ?? null,
        timeWindowStart: previous?.timeWindowStart ?? null,
        timeWindowEnd: previous?.timeWindowEnd ?? null,
      };
    });

    await tx.tripStop.deleteMany({ where: { tenantId: tenant.id, tripId } });
    if (data.length > 0) await tx.tripStop.createMany({ data });
    // Si la ruta cambió, las estimaciones calculadas con las paradas anteriores dejan de valer.
    const route = (stops: { latitude: number | null; longitude: number | null }[]) =>
      JSON.stringify(stops.filter((stop) => stop.latitude != null && stop.longitude != null).map((stop) => [stop.latitude, stop.longitude]));
    if (route(trip.stops) !== route(data)) {
      await tx.tripRouteEstimate.updateMany({ where: { tenantId: tenant.id, tripId }, data: { status: "STALE" } });
    }
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "trip.stops.saved",
      entity: "Trip",
      entityId: tripId,
      after: { stopCount: data.length },
    }, tx);
    return null;
  });
  if (problem) return actionError(problem);

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk(input.stops.length === 0 ? "Se quitaron las paradas del viaje." : "Paradas guardadas.");
}
