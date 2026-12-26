/**
 * Tarifario y «Listo para facturar» (Fase 3, ADR-042). PURO: sin base de datos ni IA.
 *
 * - El dinero vive en **unidades mínimas enteras** (centavos): nunca coma flotante.
 * - Ningún modelo de lenguaje decide un monto: la tarifa la fija una persona autorizada.
 * - El ITBMS (7 %) es **referencial y aparte**: este módulo no emite facturas ni se conecta a la DGI.
 */

export const BILLING_CURRENCY = "USD";
/** Tope por tarifa: 1.000.000,00 (evita errores de captura y desbordes). */
export const MAX_RATE_MINOR = 100_000_000;
/** ITBMS general en puntos base (700 = 7 %). */
export const ITBMS_BASIS_POINTS = 700;

/** «1250», «1250.5», «1,250.50», «$ 1 250,50» no: solo coma de miles o punto decimal, máx. 2 decimales. */
export function parseMoneyToMinor(input: string | null | undefined): number | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().replace(/^\$\s*/, "");
  if (!/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.replace(/,/g, "").split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor <= 0 || minor > MAX_RATE_MINOR) return null;
  return minor;
}

/** Formato para pantalla: «1,250.50». Sin símbolo; la moneda se muestra aparte. */
export function formatMinor(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(minor));
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${whole}.${(abs % 100).toString().padStart(2, "0")}`;
}

/** Valor de CSV/entrada: «1250.50» (sin separador de miles). */
export function minorToPlain(minor: number): string {
  const abs = Math.abs(Math.trunc(minor));
  return `${minor < 0 ? "-" : ""}${Math.floor(abs / 100)}.${(abs % 100).toString().padStart(2, "0")}`;
}

/** ITBMS referencial con redondeo half-up en centavos enteros. */
export function itbmsMinor(amountMinor: number, basisPoints: number = ITBMS_BASIS_POINTS): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return 0;
  return Math.floor((amountMinor * basisPoints + 5_000) / 10_000);
}

/** Categoría de la línea que hace de base del cobro (ADR-081). */
export const BASE_CATEGORY = "TARIFA_BASE";
/** El ITBMS que se cobra es del fisco: no es ingreso de la empresa. */
export const TAX_CATEGORY = "IMPUESTO";

/** Línea financiera tal como la necesita el cobro; el monto va en centavos. */
export type ChargeLine = {
  kind: "INGRESO" | "COSTO";
  category: string;
  amountMinor: number;
  billable: boolean;
  voidedAt?: Date | null;
};

/** Lo que se cobra al cliente y cuenta como ingreso: vigente, facturable y sin impuesto. */
export function isBillableIncome(line: { kind: string; category: string; billable: boolean; voidedAt?: Date | null }): boolean {
  return !line.voidedAt && line.kind === "INGRESO" && line.billable && line.category !== TAX_CATEGORY;
}

/** Monto de una línea (`Decimal(14,2)` de la base) en centavos. */
export function amountToMinor(amount: { toString(): string } | number): number {
  return Math.round(Number(amount) * 100);
}

export type TripCharge = {
  /** Líneas «Tarifa base» del viaje o, si no hay, la tarifa; `null` = no hay ninguna de las dos. */
  baseMinor: number | null;
  /** Demás ingresos facturables (recargos, esperas, servicios…). */
  extrasMinor: number;
  /** Lo que se cobra, sin impuesto; `null` mientras falte la base. */
  totalMinor: number | null;
  /** La base sale de la tarifa: todavía no hay una línea que la registre. */
  fromRate: boolean;
};

/**
 * Cuánto se cobra por un viaje (ADR-081). Es la única regla: la usan el tablero, sus totales, el CSV, la marca de
 * «facturado» y la rentabilidad. La línea «Tarifa base» manda sobre la tarifa; los demás ingresos se suman.
 */
export function tripCharge(lines: readonly ChargeLine[], rateMinor: number | null): TripCharge {
  let lineBaseMinor = 0;
  let hasBaseLine = false;
  let extrasMinor = 0;
  for (const line of lines) {
    if (!isBillableIncome(line)) continue;
    if (line.category === BASE_CATEGORY) {
      hasBaseLine = true;
      lineBaseMinor += line.amountMinor;
    } else extrasMinor += line.amountMinor;
  }
  const baseMinor = hasBaseLine ? lineBaseMinor : rateMinor;
  return {
    baseMinor,
    extrasMinor,
    totalMinor: baseMinor === null ? null : baseMinor + extrasMinor,
    fromRate: !hasBaseLine && rateMinor !== null,
  };
}

export type BillingRate = { customerAccountId: string; serviceTypeId: string; amountMinor: number; currency: string; active: boolean };
export type BillingTrip = {
  id: string;
  reference: string;
  customerAccountId: string;
  serviceTypeId: string;
  closedAt: Date | null;
  status: string;
  /** Líneas financieras del viaje; sin ellas el cobro es la tarifa. */
  lines?: readonly ChargeLine[];
};

export type BillingBoard<T extends BillingTrip> = {
  /** Viajes cerrados sin marca y con base (tarifa activa o línea «Tarifa base»). `amountMinor` no lleva impuesto. */
  ready: Array<T & { amountMinor: number; baseMinor: number; extrasMinor: number; currency: string; itbmsMinor: number; totalMinor: number }>;
  /** Viajes cerrados sin base: hay que definir la tarifa para poder facturarlos. */
  missingRate: Array<T & { extrasMinor: number }>;
  /** Cantidad ya marcada como facturada. */
  billedCount: number;
};

/**
 * Clasifica los viajes. Solo cuentan los CLOSED (cierre = evidencia aprobada). Una tarifa
 * inactiva se trata como inexistente. El monto lo decide `tripCharge`; al marcar como
 * facturado se congela una copia en la marca.
 */
export function buildBillingBoard<T extends BillingTrip>(
  trips: readonly T[],
  rates: readonly BillingRate[],
  billedTripIds: ReadonlySet<string>,
): BillingBoard<T> {
  const rateByKey = new Map<string, BillingRate>();
  for (const rate of rates) if (rate.active) rateByKey.set(`${rate.customerAccountId}:${rate.serviceTypeId}`, rate);
  const ready: BillingBoard<T>["ready"] = [];
  const missingRate: BillingBoard<T>["missingRate"] = [];
  let billedCount = 0;
  for (const trip of trips) {
    if (trip.status !== "CLOSED") continue;
    if (billedTripIds.has(trip.id)) {
      billedCount += 1;
      continue;
    }
    const rate = rateByKey.get(`${trip.customerAccountId}:${trip.serviceTypeId}`);
    const charge = tripCharge(trip.lines ?? [], rate?.amountMinor ?? null);
    if (charge.totalMinor === null || charge.baseMinor === null) {
      missingRate.push({ ...trip, extrasMinor: charge.extrasMinor });
      continue;
    }
    const tax = itbmsMinor(charge.totalMinor);
    ready.push({
      ...trip,
      amountMinor: charge.totalMinor,
      baseMinor: charge.baseMinor,
      extrasMinor: charge.extrasMinor,
      currency: rate?.currency ?? BILLING_CURRENCY,
      itbmsMinor: tax,
      totalMinor: charge.totalMinor + tax,
    });
  }
  ready.sort((a, b) => (a.closedAt?.getTime() ?? 0) - (b.closedAt?.getTime() ?? 0) || a.reference.localeCompare(b.reference));
  return { ready, missingRate, billedCount };
}
