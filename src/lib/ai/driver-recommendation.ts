import { PANAMA_TZ } from "@/lib/datetime";
import { AVAILABILITY_TYPE_LABELS, driverAvailability } from "@/lib/drivers/availability";
import { resourceConflict } from "@/lib/domain/resource-conflict";
import type { DayOfWeek, TripStatus } from "@/generated/prisma";

export interface DriverCandidate {
  id: string;
  name: string;
  code: string;
  status: string;
  vehicleType?: string;
  tenantId: string;
  /** Motivo por el que la asignación lo rechazaría (documento vencido, servicio no autorizado). */
  blockReason?: string;
}

export interface DriverWorkScheduleEntry {
  driverId: string;
  dayOfWeek: DayOfWeek;
  startTimeLocal: string;
  endTimeLocal: string;
  breakStartLocal?: string | null;
  breakEndLocal?: string | null;
  isActive: boolean;
}

export interface DriverAvailabilityExceptionEntry {
  driverId: string;
  date: Date;
  type: string;
  startTimeLocal?: string | null;
  endTimeLocal?: string | null;
}

export interface AssignedTrip {
  tripId: string;
  driverId: string;
  scheduledAt: Date;
  estimatedEndAt?: Date | null;
  status: string;
}

export interface DriverStats {
  driverId: string;
  incidentsLast30d: number;
  tripsToday: number;
}

export interface RecommendationInput {
  tenantId: string;
  tripId: string;
  plannedStartAt: Date;
  /** Zona IANA en la que se leen el día y la hora de los horarios de trabajo. Por defecto Panamá. */
  timeZone?: string;
  requiredVehicleType?: string;
  drivers: DriverCandidate[];
  workSchedules: DriverWorkScheduleEntry[];
  availabilityExceptions: DriverAvailabilityExceptionEntry[];
  assignedTrips: AssignedTrip[];
  driverStats: DriverStats[];
  estimatedDurationSeconds?: number;
  /** Instante de la evaluación; por defecto, ahora. */
  now?: Date;
}

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";

export interface ScoredDriver {
  driverId: string;
  driverName: string;
  driverCode: string;
  score: number;
  isEligible: boolean;
  reasons: string[];
  warnings: string[];
  disqualificationReason?: string;
  /** Riesgo de elegir a este conductor; descartado = alto. */
  riskLevel: RiskLevel;
}

export interface RecommendationResult {
  recommended: ScoredDriver | null;
  alternatives: ScoredDriver[];
  disqualified: ScoredDriver[];
  explanation: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  generatedBy: "RULES_ENGINE";
}

export function recommendDriverForTrip(input: RecommendationInput): RecommendationResult {
  const {
    tenantId,
    plannedStartAt,
    requiredVehicleType,
    drivers,
    workSchedules,
    availabilityExceptions,
    assignedTrips,
    driverStats,
    estimatedDurationSeconds,
  } = input;

  const validDrivers = drivers.filter((d) => d.tenantId === tenantId);

  if (validDrivers.length === 0) {
    return {
      recommended: null,
      alternatives: [],
      disqualified: [],
      explanation: "No hay conductores disponibles en esta empresa.",
      riskLevel: "HIGH",
      generatedBy: "RULES_ENGINE",
    };
  }

  const tz = input.timeZone ?? PANAMA_TZ;
  const durationSeconds = estimatedDurationSeconds || 3600;
  const now = input.now ?? new Date();

  const statsMap = new Map(driverStats.map((s) => [s.driverId, s]));

  const scored: ScoredDriver[] = validDrivers.map((driver) => {
    let score = 0;
    const reasons: string[] = [];
    const warnings: string[] = [];
    let disqualificationReason: string | undefined;

    if (driver.status !== "AVAILABLE") {
      disqualificationReason = `Conductor inactivo (estado: ${driver.status})`;
      score -= 20;
    }
    if (driver.blockReason) disqualificationReason = driver.blockReason;

    const availability = driverAvailability(
      plannedStartAt,
      workSchedules.filter((ws) => ws.driverId === driver.id),
      availabilityExceptions.filter((e) => e.driverId === driver.id),
      tz,
    );
    if (availability.schedule === "on") {
      score += 30;
      reasons.push("Dentro de horario laboral");
    } else if (!availability.extraShift) {
      // El turno extra anula la penalización del horario semanal.
      if (availability.schedule === "off") {
        score -= 30;
        warnings.push("Fuera de horario laboral");
      } else {
        score -= 10;
        warnings.push("Sin horario configurado para este día");
      }
    }
    if (availability.onBreak && !availability.extraShift) {
      score -= 10;
      warnings.push("En horario de descanso");
    }

    if (availability.absence) {
      disqualificationReason = `No disponible: ${AVAILABILITY_TYPE_LABELS[availability.absence] ?? availability.absence}`;
      score -= 40;
    } else if (availability.extraShift) {
      score += 5;
      reasons.push("Turno extra registrado");
    }

    const conflictingTrips = assignedTrips.filter((t) => {
      // El propio viaje no es un conflicto: su conductor actual puede seguir siendo el recomendado.
      if (t.driverId !== driver.id || t.tripId === input.tripId) return false;
      if (t.status === "CANCELLED" || t.status === "CLOSED") return false;
      const expected = t.estimatedEndAt ? (t.estimatedEndAt.getTime() - t.scheduledAt.getTime()) / 1000 : 3600;
      return resourceConflict(
        { start: plannedStartAt, durationSeconds },
        { scheduledAt: t.scheduledAt, expectedDuration: expected, status: t.status as TripStatus },
        now,
      );
    });

    if (conflictingTrips.length > 0) {
      score -= 40;
      disqualificationReason = `Conflicto con ${conflictingTrips.length} viaje(s) asignado(s)`;
      warnings.push(`Solapamiento con viaje(s): ${conflictingTrips.map((t) => t.tripId.slice(0, 8)).join(", ")}`);
    } else {
      score += 20;
      reasons.push("Sin conflicto de viajes");
    }

    if (requiredVehicleType && driver.vehicleType) {
      if (driver.vehicleType.toLowerCase() === requiredVehicleType.toLowerCase()) {
        score += 15;
        reasons.push("Vehículo compatible");
      } else {
        score -= 10;
        warnings.push(`Vehículo ${driver.vehicleType} no coincide con requerido ${requiredVehicleType}`);
      }
    }

    const stats = statsMap.get(driver.id);
    if (stats) {
      if (stats.incidentsLast30d > 3) {
        score -= 15;
        warnings.push(`${stats.incidentsLast30d} incidencias en 30 días`);
      } else if (stats.incidentsLast30d === 0) {
        score += 10;
        reasons.push("Sin incidencias recientes");
      }

      const maxTripsDay = 5;
      if (stats.tripsToday < maxTripsDay) {
        const loadScore = Math.round(10 * (1 - stats.tripsToday / maxTripsDay));
        score += loadScore;
        reasons.push(`Carga del día: ${stats.tripsToday} viaje(s)`);
      } else {
        score -= 5;
        warnings.push(`Alta carga: ${stats.tripsToday} viajes hoy`);
      }
    }

    const isEligible = !disqualificationReason;

    return {
      driverId: driver.id,
      driverName: driver.name,
      driverCode: driver.code,
      score,
      isEligible,
      reasons,
      warnings,
      disqualificationReason,
      riskLevel: driverRisk(score, warnings.length, isEligible),
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const eligible = scored.filter((s) => s.isEligible);
  const disqualified = scored.filter((s) => !s.isEligible);

  const recommended = eligible[0] ?? null;
  const alternatives = eligible.slice(1);

  const riskLevel: RiskLevel = recommended?.riskLevel ?? "HIGH";

  let explanation: string;
  if (!recommended) {
    explanation = `No se encontró conductor elegible. ${disqualified.length} conductor(es) descartado(s).`;
  } else {
    explanation = `${recommended.driverName} (${recommended.driverCode}) recomendado con score ${recommended.score}. ${recommended.reasons.join(". ")}.`;
    if (recommended.warnings.length > 0) {
      explanation += ` Advertencias: ${recommended.warnings.join(". ")}.`;
    }
  }

  return {
    recommended,
    alternatives,
    disqualified,
    explanation,
    riskLevel,
    generatedBy: "RULES_ENGINE",
  };
}

function driverRisk(score: number, warningCount: number, isEligible: boolean): RiskLevel {
  if (!isEligible) return "HIGH";
  return warningCount > 2 || score < 30 ? "MEDIUM" : "LOW";
}
