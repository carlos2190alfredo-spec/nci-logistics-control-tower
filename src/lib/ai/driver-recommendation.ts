import { PANAMA_TZ, tenantLocalDate, tenantLocalTime, tenantLocalWeekday } from "@/lib/datetime";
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
  lastPwaSyncAt?: Date | null;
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

export interface ScoredDriver {
  driverId: string;
  driverName: string;
  driverCode: string;
  score: number;
  isEligible: boolean;
  reasons: string[];
  warnings: string[];
  disqualificationReason?: string;
}

export interface RecommendationResult {
  recommended: ScoredDriver | null;
  alternatives: ScoredDriver[];
  disqualified: ScoredDriver[];
  explanation: string;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  generatedBy: "RULES_ENGINE";
}

const DAY_MAP: Record<number, DayOfWeek> = {
  0: "SUNDAY",
  1: "MONDAY",
  2: "TUESDAY",
  3: "WEDNESDAY",
  4: "THURSDAY",
  5: "FRIDAY",
  6: "SATURDAY",
};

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

  // Día, hora y fecha en la zona de la EMPRESA, no la del servidor: un horario "lunes 06:00-20:00" se compara con la
  // hora de pared de Panamá aunque el proceso corra en UTC.
  const tz = input.timeZone ?? PANAMA_TZ;
  const weekday = tenantLocalWeekday(plannedStartAt, tz);
  const dayOfWeek = weekday === null ? undefined : DAY_MAP[weekday];
  const timeLocal = tenantLocalTime(plannedStartAt, tz);
  const dateStr = tenantLocalDate(plannedStartAt, tz);
  const durationSeconds = estimatedDurationSeconds || 3600;
  const now = input.now ?? new Date();
  // Un turno nocturno empieza el día anterior: la madrugada del martes pertenece al horario del lunes.
  const previousDay = weekday === null ? undefined : DAY_MAP[(weekday + 6) % 7];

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

    const scheduleOf = (day: DayOfWeek | undefined) =>
      workSchedules.find((ws) => ws.driverId === driver.id && ws.dayOfWeek === day && ws.isActive);
    const overnight = scheduleOf(previousDay);
    const fromYesterday =
      overnight && overnight.endTimeLocal < overnight.startTimeLocal && timeLocal <= overnight.endTimeLocal
        ? overnight
        : undefined;
    const schedule = fromYesterday ?? scheduleOf(dayOfWeek);

    if (schedule) {
      const onShift = fromYesterday
        ? true
        : schedule.endTimeLocal < schedule.startTimeLocal
          ? timeLocal >= schedule.startTimeLocal
          : isTimeInRange(timeLocal, schedule.startTimeLocal, schedule.endTimeLocal);
      if (onShift) {
        score += 30;
        reasons.push("Dentro de horario laboral");
      } else {
        score -= 30;
        warnings.push("Fuera de horario laboral");
      }

      if (schedule.breakStartLocal && schedule.breakEndLocal) {
        if (isTimeInWindow(timeLocal, schedule.breakStartLocal, schedule.breakEndLocal)) {
          score -= 10;
          warnings.push("En horario de descanso");
        }
      }
    } else {
      score -= 10;
      warnings.push("Sin horario configurado para este día");
    }

    // Todas las del día; las que traen horas solo cuentan dentro de ellas.
    const exceptions = availabilityExceptions.filter(
      (e) =>
        e.driverId === driver.id &&
        e.date.toISOString().slice(0, 10) === dateStr &&
        (!e.startTimeLocal || !e.endTimeLocal || isTimeInWindow(timeLocal, e.startTimeLocal, e.endTimeLocal)),
    );
    const absence = exceptions.find((e) => e.type !== "EXTRA_SHIFT");
    if (absence) {
      disqualificationReason = `No disponible: ${exceptionTypeLabel(absence.type)}`;
      score -= 40;
    } else if (exceptions.length > 0) {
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

      if (stats.lastPwaSyncAt) {
        const syncAgeMs = Date.now() - stats.lastPwaSyncAt.getTime();
        const ONE_HOUR = 3600_000;
        if (syncAgeMs < ONE_HOUR) {
          score += 5;
          reasons.push("PWA sincronizada recientemente");
        } else if (syncAgeMs > 24 * ONE_HOUR) {
          score -= 10;
          warnings.push("PWA sin sincronización en 24h+");
        }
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
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const eligible = scored.filter((s) => s.isEligible);
  const disqualified = scored.filter((s) => !s.isEligible);

  const recommended = eligible[0] ?? null;
  const alternatives = eligible.slice(1);

  let riskLevel: "LOW" | "MEDIUM" | "HIGH" = "LOW";
  if (!recommended) {
    riskLevel = "HIGH";
  } else if (recommended.warnings.length > 2 || recommended.score < 30) {
    riskLevel = "MEDIUM";
  }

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

function isTimeInRange(time: string, start: string, end: string): boolean {
  return time >= start && time <= end;
}

/** Ventana horaria que puede cruzar medianoche. */
function isTimeInWindow(time: string, start: string, end: string): boolean {
  return end < start ? time >= start || time <= end : isTimeInRange(time, start, end);
}

function exceptionTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    DAY_OFF: "Día libre",
    VACATION: "Vacaciones",
    SICK_LEAVE: "Incapacidad",
    EXTRA_SHIFT: "Turno extra",
    CUSTOM_UNAVAILABLE: "No disponible",
  };
  return labels[type] ?? type;
}
