import { PANAMA_TZ, parseTenantLocal, tenantLocalDate } from "@/lib/datetime";

/**
 * Periodo de la pantalla Rentabilidad (ADR-047). PURO y determinista, sin base de datos ni IA.
 *
 * - Los días son los de la empresa (Panamá, UTC-5, sin horario de verano), nunca los de la zona del servidor.
 * - Un periodo es un intervalo de instantes `[from, toExclusive)` (inclusive/exclusivo), listo para `{ gte, lt }`.
 * - Los valores vienen de la URL, así que NADA se confía: una clave desconocida o una fecha mal escrita cae a
 *   «todo el historial» y devuelve `error` para mostrarlo; no se «corrige» en silencio.
 * - Los viajes se filtran por su fecha programada y el mantenimiento por su fecha de finalización.
 */

export const PERIOD_KEYS = ["todo", "mes", "mes_anterior", "30d", "90d", "anio", "personalizado"] as const;
export type PeriodKey = (typeof PERIOD_KEYS)[number];

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  todo: "Todo el historial",
  mes: "Este mes",
  mes_anterior: "Mes anterior",
  "30d": "Últimos 30 días",
  "90d": "Últimos 90 días",
  anio: "Este año",
  personalizado: "Rango personalizado",
};

/** Tope del rango personalizado: más de esto casi siempre es un error de captura (año mal tecleado). */
export const MAX_CUSTOM_RANGE_DAYS = 3660;

export type ResolvedPeriod = {
  key: PeriodKey;
  /** Texto legible del periodo, p. ej. «Este mes (1 dic – 31 dic 2026)». */
  label: string;
  /** Primer instante incluido, o `null` si no hay límite inferior. */
  from: Date | null;
  /** Primer instante EXCLUIDO (inicio del día siguiente al último), o `null` si no hay límite superior. */
  toExclusive: Date | null;
  /** Primer día (`YYYY-MM-DD`) en hora de la empresa, o `null`. */
  fromDay: string | null;
  /** Último día incluido (`YYYY-MM-DD`) en hora de la empresa, o `null`. */
  toDay: string | null;
  /** Presente cuando la entrada no era válida y se usó «todo el historial». */
  error?: string;
};

export type PeriodInput = {
  periodo?: string | null;
  desde?: string | null;
  hasta?: string | null;
};

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** `YYYY-MM-DD` válido de calendario (rechaza 2026-02-31) o `null`. */
function parseDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = DAY_PATTERN.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Máximo 2998: el día siguiente al último incluido (3000-01-01) no debe salirse del calendario soportado.
  if (year < 1900 || year > 2998) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function dayToUtcMs(day: string): number {
  return new Date(`${day}T00:00:00.000Z`).getTime();
}

function addDays(day: string, delta: number): string {
  return new Date(dayToUtcMs(day) + delta * DAY_MS).toISOString().slice(0, 10);
}

function firstOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** Primer día del mes siguiente. */
function firstOfNextMonth(day: string): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  return month === 12 ? `${year + 1}-01-01` : `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-01`;
}

function prettyDay(day: string, withYear: boolean): string {
  const month = MONTHS[Number(day.slice(5, 7)) - 1];
  return `${Number(day.slice(8, 10))} ${month}${withYear ? ` ${day.slice(0, 4)}` : ""}`;
}

function rangeText(fromDay: string, toDay: string): string {
  if (fromDay === toDay) return prettyDay(toDay, true);
  const sameYear = fromDay.slice(0, 4) === toDay.slice(0, 4);
  return `${prettyDay(fromDay, !sameYear)} – ${prettyDay(toDay, true)}`;
}

function everything(error?: string): ResolvedPeriod {
  return { key: "todo", label: PERIOD_LABELS.todo, from: null, toExclusive: null, fromDay: null, toDay: null, ...(error ? { error } : {}) };
}

/** Construye el periodo a partir de días inclusivos `[fromDay, toDay]` en la zona de la empresa. */
function between(key: PeriodKey, fromDay: string, toDay: string, tz: string): ResolvedPeriod {
  const from = parseTenantLocal(`${fromDay}T00:00`, tz);
  const toExclusive = parseTenantLocal(`${addDays(toDay, 1)}T00:00`, tz);
  if (!from || !toExclusive) return everything("No se pudo interpretar el periodo; se muestra todo el historial.");
  const label = key === "personalizado" ? rangeText(fromDay, toDay) : `${PERIOD_LABELS[key]} (${rangeText(fromDay, toDay)})`;
  return { key, label, from, toExclusive, fromDay, toDay };
}

export function resolvePeriod(input: PeriodInput, now: Date = new Date(), tz: string = PANAMA_TZ): ResolvedPeriod {
  const raw = (input.periodo ?? "").trim();
  if (raw === "" || raw === "todo") return everything();
  if (!(PERIOD_KEYS as readonly string[]).includes(raw)) return everything("Periodo no reconocido; se muestra todo el historial.");

  const today = tenantLocalDate(now, tz);
  if (today === "") return everything("No se pudo determinar la fecha de hoy; se muestra todo el historial.");
  const key = raw as PeriodKey;

  switch (key) {
    case "mes":
      return between(key, firstOfMonth(today), addDays(firstOfNextMonth(today), -1), tz);
    case "mes_anterior": {
      const thisMonth = firstOfMonth(today);
      return between(key, firstOfMonth(addDays(thisMonth, -1)), addDays(thisMonth, -1), tz);
    }
    case "30d":
      return between(key, addDays(today, -29), today, tz);
    case "90d":
      return between(key, addDays(today, -89), today, tz);
    case "anio":
      return between(key, `${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`, tz);
    case "personalizado": {
      const fromDay = parseDay(input.desde);
      const toDay = parseDay(input.hasta);
      if (!fromDay || !toDay) return everything("Escriba las dos fechas del rango (día, mes y año válidos); se muestra todo el historial.");
      if (fromDay > toDay) return everything("La fecha «desde» es posterior a «hasta»; se muestra todo el historial.");
      if ((dayToUtcMs(toDay) - dayToUtcMs(fromDay)) / DAY_MS > MAX_CUSTOM_RANGE_DAYS) {
        return everything("El rango personalizado es demasiado largo; se muestra todo el historial.");
      }
      return between(key, fromDay, toDay, tz);
    }
    default:
      return everything();
  }
}

/** Parámetros de URL que reproducen este periodo (para enlaces al PDF y al CSV). Vacío si es «todo». */
export function periodSearchParams(period: ResolvedPeriod): Record<string, string> {
  if (period.key === "todo") return {};
  if (period.key === "personalizado" && period.fromDay && period.toDay) return { periodo: "personalizado", desde: period.fromDay, hasta: period.toDay };
  return { periodo: period.key };
}

/** Lee `periodo`/`desde`/`hasta` de un objeto de parámetros (primer valor si vienen repetidos). */
export function periodInputFrom(params: Record<string, string | string[] | undefined>): PeriodInput {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;
  return { periodo: first(params.periodo), desde: first(params.desde), hasta: first(params.hasta) };
}
