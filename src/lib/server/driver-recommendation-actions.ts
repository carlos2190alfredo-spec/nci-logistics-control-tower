"use server";

import { toRecordId } from "@/lib/ids";
import { actionError, actionOk, idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { DISQUALIFIED_PREFIX } from "@/lib/domain/driver-suggestion";
import { tenantCalendarDate, tenantDayBounds } from "@/lib/datetime";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/server/audit";
import { requireTenantPermission } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { findMissingForUnits, getRulesInForce } from "@/lib/server/compliance-rules-data";
import { recommendDriverForTrip } from "@/lib/ai/driver-recommendation";
import { blockingDocumentsNow } from "@/lib/compliance/eligibility";
import { hasActiveException } from "@/lib/compliance/exceptions";
import { ASSIGNMENT_CONFLICT_WINDOW_MS, DELIVERED_TRIP_STATUSES } from "@/lib/domain/resource-conflict";
import type { DriverCandidate, DriverStats, AssignedTrip } from "@/lib/ai/driver-recommendation";

export async function generateDriverRecommendationAction(_previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const tripId = toRecordId(formData.get("tripId"));
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.driverSuggestions.manage");

  const db = getDb();

  const trip = await db.trip.findFirst({
    where: { id: tripId, tenantId: tenant.id },
    include: {
      serviceType: true,
      routeEstimates: { where: { status: "ESTIMATED" }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  if (!trip) return actionError("El viaje no existe o no pertenece a esta empresa.");

  const drivers = await db.driver.findMany({
    where: { tenantId: tenant.id },
    include: { trips: { where: { tenantId: tenant.id }, select: { id: true } } },
  });

  const latestEstimate = trip.routeEstimates[0];
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86400_000);
  // El día del viaje es el de la EMPRESA (Panamá), no el de la zona del servidor.
  const dayBounds = tenantDayBounds(trip.scheduledAt);
  const tripDate = tenantCalendarDate(trip.scheduledAt);
  if (!dayBounds || !tripDate) throw new Error("La fecha del viaje no es válida.");

  const workSchedules = await db.driverWorkSchedule.findMany({
    where: { tenantId: tenant.id, driverId: { in: drivers.map((d) => d.id) } },
  });

  const availabilityExceptions = await db.driverAvailabilityException.findMany({
    where: {
      tenantId: tenant.id,
      driverId: { in: drivers.map((d) => d.id) },
      date: tripDate, // columna @db.Date: la fecha local del viaje, sin hora
    },
  });

  // Los mismos viajes que mira la asignación: los cercanos y los anteriores sin entregar. Más los del día, para la carga.
  const durationSeconds = latestEstimate?.durationSeconds ?? trip.expectedDuration;
  const windowEnd = new Date(
    trip.scheduledAt.getTime() + Math.max(ASSIGNMENT_CONFLICT_WINDOW_MS, durationSeconds * 1000),
  );
  const assignedTripsData = await db.trip.findMany({
    where: {
      tenantId: tenant.id,
      id: { not: trip.id },
      driverId: { in: drivers.map((d) => d.id) },
      status: { notIn: ["CANCELLED", "CLOSED"] },
      scheduledAt: { lt: windowEnd > dayBounds.end ? windowEnd : dayBounds.end },
      OR: [
        { scheduledAt: { gte: new Date(Math.min(dayBounds.start.getTime(), trip.scheduledAt.getTime() - ASSIGNMENT_CONFLICT_WINDOW_MS)) } },
        { status: { notIn: [...DELIVERED_TRIP_STATUSES] } },
      ],
    },
    select: {
      id: true,
      driverId: true,
      scheduledAt: true,
      expectedDuration: true,
      status: true,
    },
  });

  const incidents = await db.incident.groupBy({
    by: ["tripId"],
    where: {
      tenantId: tenant.id,
      createdAt: { gte: thirtyDaysAgo },
    },
    _count: true,
  });

  const tripDriverMap = new Map<string, string>();
  const allTrips = await db.trip.findMany({
    where: {
      tenantId: tenant.id,
      id: { in: incidents.map((i) => i.tripId).filter(Boolean) as string[] },
    },
    select: { id: true, driverId: true },
  });
  for (const t of allTrips) {
    if (t.driverId) tripDriverMap.set(t.id, t.driverId);
  }

  const driverIncidentMap = new Map<string, number>();
  for (const inc of incidents) {
    if (inc.tripId) {
      const did = tripDriverMap.get(inc.tripId);
      if (did) {
        driverIncidentMap.set(did, (driverIncidentMap.get(did) ?? 0) + inc._count);
      }
    }
  }

  // Lo que la asignación rechazaría: servicio no autorizado o documentos que bloquean, salvo excepción aprobada.
  const complianceDocs = await db.complianceDocument.findMany({
    where: { tenantId: tenant.id, blocksDispatch: true, entityType: "CONDUCTOR" },
    select: { name: true, entityId: true, status: true, expiresAt: true, alertDaysBefore: true, blocksDispatch: true },
  });
  const exceptions = await db.complianceException.findMany({
    where: { tenantId: tenant.id, revokedAt: null, gate: "COMPLIANCE" },
    select: { gate: true, scope: true, targetKey: true, expiresAt: true, revokedAt: true },
  });
  const rules = (await getRulesInForce(tenant.id, now)).filter((rule) => rule.blocks && rule.entityType === "CONDUCTOR");
  const missing = await findMissingForUnits(tenant.id, rules, drivers.map((d) => ({ entityType: "CONDUCTOR", code: d.code })), now);
  const blockReason = (d: (typeof drivers)[number]): string | undefined => {
    const authorizations = Array.isArray(d.authorizations) ? d.authorizations.map(String) : [];
    if (authorizations.length > 0 && !authorizations.includes(trip.serviceType.code)) {
      return `No autorizado para el servicio "${trip.serviceType.name}"`;
    }
    const keys = { tripId: trip.id, assetKeys: [`CONDUCTOR:${d.code}`] };
    if (hasActiveException(exceptions, "COMPLIANCE", keys, now)) return undefined;
    const own = complianceDocs.filter((doc) => doc.entityId.trim().toLowerCase() === d.code.trim().toLowerCase());
    const blocking = blockingDocumentsNow(own, now);
    if (blocking.length > 0) return `Documentos bloqueantes: ${blocking.map((doc) => doc.name).join(", ")}`;
    const lacking = missing.filter(({ unit }) => unit.code === d.code);
    return lacking.length > 0 ? `Faltan documentos exigidos: ${lacking.map(({ rule }) => rule.documentType).join(", ")}` : undefined;
  };

  const driverCandidates: DriverCandidate[] = drivers.map((d) => ({
    id: d.id,
    name: d.name,
    code: d.code,
    status: d.status,
    tenantId: d.tenantId,
    blockReason: blockReason(d),
  }));

  const assignedTrips: AssignedTrip[] = assignedTripsData.map((t) => ({
    tripId: t.id,
    driverId: t.driverId!,
    scheduledAt: t.scheduledAt,
    estimatedEndAt: new Date(t.scheduledAt.getTime() + t.expectedDuration * 1000),
    status: t.status,
  }));

  const driverStatsArr: DriverStats[] = drivers.map((d) => {
    const tripsToday = assignedTripsData.filter(
      (t) => t.driverId === d.id && t.scheduledAt >= dayBounds.start && t.scheduledAt < dayBounds.end,
    ).length;
    return {
      driverId: d.id,
      incidentsLast30d: driverIncidentMap.get(d.id) ?? 0,
      tripsToday,
    };
  });

  const result = recommendDriverForTrip({
    tenantId: tenant.id,
    tripId: trip.id,
    plannedStartAt: trip.scheduledAt,
    drivers: driverCandidates,
    workSchedules: workSchedules.map((ws) => ({
      driverId: ws.driverId,
      dayOfWeek: ws.dayOfWeek,
      startTimeLocal: ws.startTimeLocal,
      endTimeLocal: ws.endTimeLocal,
      breakStartLocal: ws.breakStartLocal,
      breakEndLocal: ws.breakEndLocal,
      isActive: ws.isActive,
    })),
    availabilityExceptions: availabilityExceptions.map((e) => ({
      driverId: e.driverId,
      date: e.date,
      type: e.type,
      startTimeLocal: e.startTimeLocal,
      endTimeLocal: e.endTimeLocal,
    })),
    assignedTrips,
    driverStats: driverStatsArr,
    estimatedDurationSeconds: durationSeconds,
    now,
  });

  const allScored = [
    ...(result.recommended ? [result.recommended] : []),
    ...result.alternatives,
    ...result.disqualified,
  ];

  // DB-14: las sugerencias se reemplazan enteras, de a una generación por viaje.
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM trips WHERE id = ${trip.id}::uuid AND tenant_id = ${tenant.id}::uuid FOR NO KEY UPDATE`;
    await tx.driverAssignmentRecommendation.deleteMany({
      where: { tenantId: tenant.id, tripId: trip.id, status: "GENERATED" },
    });
    if (allScored.length > 0) {
      await tx.driverAssignmentRecommendation.createMany({
        data: allScored.map((s, i) => ({
          tenantId: tenant.id,
          tripId: trip.id,
          driverId: s.driverId,
          status: "GENERATED" as const,
          score: s.score,
          rank: i + 1,
          recommendationTitle: s.isEligible
            ? `Conductor ${s.driverName} — Score ${s.score}`
            : `${DISQUALIFIED_PREFIX}${s.driverName}`,
          explanation: s.isEligible
            ? s.reasons.join(". ")
            : s.disqualificationReason ?? "No elegible",
          riskLevel: s.riskLevel,
          reasonsJson: s.reasons,
          warningsJson: s.warnings,
          generatedBy: "RULES_ENGINE" as const,
        })),
      });
    }
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.recommendation.generated",
      entity: "Trip",
      entityId: trip.id,
      after: {
        recommendedDriver: result.recommended?.driverName ?? null,
        score: result.recommended?.score ?? null,
        riskLevel: result.riskLevel,
        candidatesEvaluated: allScored.length,
      },
    }, tx);
  });

  revalidatePath(`/t/${tenantSlug}`);
  return idleActionResult;
}

/** Descartar la sugerencia vigente: queda registrada y ya no pide motivo al asignar a otra persona. */
export async function dismissDriverRecommendationAction(tenantSlug: string, _previous: ActionResult, formData: FormData): Promise<ActionResult> {
  const { user, tenant, membership } = await requireTenantPermission(tenantSlug, "tenant.driverSuggestions.manage");
  const recommendationId = toRecordId(formData.get("recommendationId"));
  const db = getDb();
  const recommendation = await db.driverAssignmentRecommendation.findFirst({
    where: { id: recommendationId, tenantId: tenant.id },
    select: { id: true, tripId: true, driverId: true },
  });
  if (!recommendation) return actionError("La sugerencia no existe o no pertenece a esta empresa.");

  const dismissed = await db.$transaction(async (tx) => {
    const result = await tx.driverAssignmentRecommendation.updateMany({
      where: { id: recommendation.id, tenantId: tenant.id, status: "GENERATED" },
      data: { status: "DISMISSED", dismissedAt: new Date() },
    });
    if (result.count === 0) return false;
    await audit({
      tenantId: tenant.id,
      actorId: user.id,
      actorRole: membership.role,
      action: "driver.recommendation.dismissed",
      entity: "Trip",
      entityId: recommendation.tripId,
      after: { recommendationId: recommendation.id, driverId: recommendation.driverId },
    }, tx);
    return true;
  });
  if (!dismissed) return actionError("Esa sugerencia ya estaba resuelta. Recargue la página.");

  revalidatePath(`/t/${tenantSlug}`, "layout");
  return actionOk("Sugerencia descartada.");
}
