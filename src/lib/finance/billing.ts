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

export type BillingRate = { customerAccountId: string; serviceTypeId: string; amountMinor: number; currency: string; active: boolean };
export type BillingTrip = {
  id: string;
  reference: string;
  customerAccountId: string;
  serviceTypeId: string;
  closedAt: Date | null;
  status: string;
};

export type BillingBoard<T extends BillingTrip> = {
  /** Viajes cerrados con tarifa activa y sin marca de facturado. */
  ready: Array<T & { amountMinor: number; currency: string; itbmsMinor: number; totalMinor: number }>;
  /** Viajes cerrados sin tarifa activa: hay que definirla para poder facturarlos. */
  missingRate: T[];
  /** Cantidad ya marcada como facturada. */
  billedCount: number;
};

/**
 * Clasifica los viajes. Solo cuentan los CLOSED (cierre = evidencia aprobada). Una tarifa
 * inactiva se trata como inexistente. El monto sale de la tarifa vigente; al marcar como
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
  const missingRate: T[] = [];
  let billedCount = 0;
  for (const trip of trips) {
    if (trip.status !== "CLOSED") continue;
    if (billedTripIds.has(trip.id)) {
      billedCount += 1;
      continue;
    }
    const rate = rateByKey.get(`${trip.customerAccountId}:${trip.serviceTypeId}`);
    if (!rate) {
      missingRate.push(trip);
      continue;
    }
    const tax = itbmsMinor(rate.amountMinor);
    ready.push({ ...trip, amountMinor: rate.amountMinor, currency: rate.currency, itbmsMinor: tax, totalMinor: rate.amountMinor + tax });
  }
  ready.sort((a, b) => (a.closedAt?.getTime() ?? 0) - (b.closedAt?.getTime() ?? 0) || a.reference.localeCompare(b.reference));
  return { ready, missingRate, billedCount };
}
