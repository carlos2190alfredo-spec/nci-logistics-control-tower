/**
 * Marcas «facturado» anteriores a ADR-081: el monto se congeló sin dejar una línea en Rentabilidad.
 * - Marca sin ningún ingreso facturable → se crea la línea «Tarifa base» por el monto de la marca.
 * - La suma de los ingresos ya coincide con la marca → no se toca.
 * - Cualquier otra diferencia → solo se lista, para que una persona la revise; no se impone ningún monto.
 * Sin `apply` no escribe nada. Repetirlo no duplica: lo ya corregido pasa a coincidir.
 */
import type { PrismaClient } from "../../src/generated/prisma";
import { BASE_CATEGORY, amountToMinor, minorToPlain } from "../../src/lib/finance/billing";
import { BILLABLE_INCOME_WHERE } from "../../src/lib/server/billing-data";

export type BillingMismatch = { tenantSlug: string; reference: string; tripId: string; markedMinor: number; linesMinor: number };

export type BillingBackfill = {
  /** Marcas revisadas. */
  checked: number;
  /** Ya cuadraban. */
  matching: number;
  /** Sin ingresos: línea creada (o por crear, en simulación). */
  missing: Array<{ tenantSlug: string; reference: string; tripId: string; markedMinor: number }>;
  mismatched: BillingMismatch[];
};

const BATCH = 500;

export async function backfillBillingLines(db: PrismaClient, options: { apply: boolean; tenantSlug?: string }): Promise<BillingBackfill> {
  const result: BillingBackfill = { checked: 0, matching: 0, missing: [], mismatched: [] };
  let afterId: string | null = null;
  for (;;) {
    const marks: Awaited<ReturnType<typeof readMarks>> = await readMarks(afterId);
    for (const mark of marks) {
      result.checked += 1;
      const entry = { tenantSlug: mark.tenant.slug, reference: mark.trip.reference, tripId: mark.tripId, markedMinor: mark.amountMinor };
      const lines = mark.trip.financialEntries;
      if (lines.length === 0) {
        if (options.apply && !(await createLine(mark))) continue;
        result.missing.push(entry);
        continue;
      }
      const linesMinor = lines.reduce((sum, line) => sum + amountToMinor(line.amount), 0);
      if (linesMinor === mark.amountMinor) result.matching += 1;
      else result.mismatched.push({ ...entry, linesMinor });
    }
    if (marks.length < BATCH) return result;
    afterId = marks[marks.length - 1].id;
  }

  function readMarks(after: string | null) {
    return db.tripBillingMark.findMany({
      where: { ...(options.tenantSlug ? { tenant: { slug: options.tenantSlug } } : {}), ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: "asc" },
      take: BATCH,
      include: {
        tenant: { select: { slug: true } },
        trip: { select: { reference: true, financialEntries: { where: BILLABLE_INCOME_WHERE, select: { amount: true } } } },
      },
    });
  }

  /** Con el viaje bloqueado se vuelve a comprobar: alguien pudo anular la marca o registrar un ingreso entretanto. */
  function createLine(mark: { id: string; tenantId: string; tripId: string; amountMinor: number; currency: string; markedById: string | null }) {
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM trips WHERE id = ${mark.tripId}::uuid AND tenant_id = ${mark.tenantId}::uuid FOR UPDATE`;
      const scope = { tenantId: mark.tenantId, tripId: mark.tripId };
      if ((await tx.tripBillingMark.count({ where: { id: mark.id, tenantId: mark.tenantId } })) === 0) return false;
      if ((await tx.tripFinancialEntry.count({ where: { ...scope, ...BILLABLE_INCOME_WHERE } })) > 0) return false;
      const line = await tx.tripFinancialEntry.create({
        data: {
          ...scope, kind: "INGRESO", category: BASE_CATEGORY, amount: minorToPlain(mark.amountMinor), currency: mark.currency,
          billable: true, fromRateCard: true, createdById: mark.markedById, notes: "Monto de la marca «facturado» anterior.",
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: mark.tenantId, action: "finance.entry.backfill", entity: "TripFinancialEntry", entityId: line.id,
          after: { tripId: mark.tripId, amountMinor: mark.amountMinor, source: "scripts/backfill-billing-lines" },
        },
      });
      return true;
    });
  }
}
