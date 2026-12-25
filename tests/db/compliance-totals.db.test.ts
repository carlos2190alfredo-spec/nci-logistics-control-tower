import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { summarizeCompliance } from "@/lib/compliance/summary";
import { getCompliancePage, getComplianceTotals } from "@/lib/server/compliance-data";
import { ComplianceDocStatus, type Prisma } from "@/generated/prisma";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Semáforo y cifras de cumplimiento contados en la base: mismas reglas que el cálculo en memoria (ADR-064). */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let empty: TestTenant;

/** 23 de diciembre de 2026, mediodía de Panamá. */
const NOW = new Date("2026-12-23T17:00:00Z");
const dateOnly = (offset: number) => new Date(Date.UTC(2026, 11, 23 + offset));
const STATUSES = Object.values(ComplianceDocStatus);
const ALERTS = [[120, 90, 60, 30, 15, 7, 3], [30, 7], [0], [-5], []];

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  empty = await createTestTenant(db);
});

afterAll(async () => {
  for (const tenant of [a, b, empty]) await destroyTestTenant(db, tenant.id);
  await db.$disconnect();
});

const row = (tenantId: string, data: Partial<Prisma.ComplianceDocumentCreateManyInput> = {}) => ({
  tenantId,
  entityType: "VEHICULO" as const,
  entityId: "ZZ-V",
  documentType: "Placa",
  name: "Placa",
  status: "VIGENTE" as const,
  ...data,
});

async function replaceDocs(tenantId: string, docs: Prisma.ComplianceDocumentCreateManyInput[]) {
  await db.complianceDocument.deleteMany({ where: { tenantId } });
  await db.complianceDocument.createMany({ data: docs });
}

async function inMemory(tenantId: string, now: Date) {
  const { light, counts, blockingCount } = summarizeCompliance(await db.complianceDocument.findMany({ where: { tenantId } }), now);
  return { light, counts, blockingCount };
}

describe("semáforo y cifras contados en la base", () => {
  it("coinciden con el cálculo en memoria para cada estado, fecha y ventana de aviso", async () => {
    // Cada estado guardado, con y sin bloqueo; la fecha y la ventana se cambian en cada vuelta.
    await replaceDocs(
      a.id,
      STATUSES.flatMap((status) => [true, false].map((blocksDispatch) => row(a.id, { status, blocksDispatch }))),
    );
    const expiries = [
      null,
      ...[-400, -1, 0, 1, 3, 4, 7, 8, 30, 31, 120, 121].map(dateOnly),
      // Instantes alrededor de la medianoche de Panamá (05:00 UTC): caen en el día anterior o en el siguiente.
      ...["2026-12-23T04:59:59.999Z", "2026-12-23T05:00:00.000Z", "2026-12-24T04:59:59.999Z", "2026-12-24T05:00:00.000Z"].map(
        (value) => new Date(value),
      ),
      new Date("2026-12-23T00:00:00.001Z"),
    ];
    // Antes y después de la medianoche de Panamá, cuando en UTC ya es otro día.
    const moments = [NOW, new Date("2026-12-23T04:59:59.999Z"), new Date("2026-12-24T02:00:00Z")];

    for (const expiresAt of expiries) {
      for (const alertDaysBefore of ALERTS) {
        await db.complianceDocument.updateMany({ where: { tenantId: a.id }, data: { expiresAt, alertDaysBefore } });
        for (const now of moments) {
          const label = `vence ${expiresAt?.toISOString() ?? "nunca"}, avisos [${alertDaysBefore}], ahora ${now.toISOString()}`;
          expect(await getComplianceTotals(a.id, now), label).toEqual(await inMemory(a.id, now));
        }
      }
    }
  }, 120_000);

  it.each([
    ["ROJO", [{ blocksDispatch: true, expiresAt: dateOnly(-1) }, { status: "PENDIENTE" as const, blocksDispatch: true }], 1],
    ["GRIS", [{ status: "PENDIENTE" as const, blocksDispatch: true }, { expiresAt: dateOnly(-1) }], 0],
    ["AMARILLO", [{ expiresAt: dateOnly(5), alertDaysBefore: [7] }, { blocksDispatch: true }], 0],
    ["VERDE", [{ expiresAt: dateOnly(0), alertDaysBefore: [] }, { status: "PENDIENTE" as const }], 0],
  ])("semáforo %s", async (light, docs, blockingCount) => {
    await replaceDocs(a.id, docs.map((doc) => row(a.id, doc)));
    expect(await getComplianceTotals(a.id, NOW)).toMatchObject({ light, blockingCount });
  });

  it("cada empresa cuenta solo lo suyo y sin documentos queda en verde", async () => {
    await replaceDocs(a.id, [row(a.id), row(a.id), row(a.id, { status: "EN_REVISION" })]);
    await replaceDocs(b.id, [row(b.id, { blocksDispatch: true, expiresAt: dateOnly(-1) })]);

    const own = await getComplianceTotals(a.id, NOW);
    expect(own).toMatchObject({ light: "VERDE", blockingCount: 0 });
    expect(own.counts).toMatchObject({ VIGENTE: 2, EN_REVISION: 1, VENCIDO: 0 });

    const other = await getComplianceTotals(b.id, NOW);
    expect(other).toMatchObject({ light: "ROJO", blockingCount: 1 });
    expect(other.counts).toMatchObject({ VIGENTE: 0, EN_REVISION: 0, VENCIDO: 1 });

    const none = await getComplianceTotals(empty.id, NOW);
    expect(none).toMatchObject({ light: "VERDE", blockingCount: 0 });
    expect(Object.values(none.counts).every((count) => count === 0)).toBe(true);
    expect(await getCompliancePage(empty.id, 1, NOW)).toMatchObject({ rows: [], total: 0, page: 1, pageCount: 1 });
  });
});

describe("«Reemplazado» en la página", () => {
  const suspended = { status: "SUSPENDIDO" as const };
  const replacedKeys = async () => [...(await getCompliancePage(a.id, 1, NOW)).replaced].sort();

  it("no usa el documento vigente de otra empresa", async () => {
    await replaceDocs(a.id, [row(a.id, suspended)]);
    await replaceDocs(b.id, [row(b.id)]);
    expect(await replacedKeys()).toEqual([]);
  });

  it("no distingue mayúsculas, ignora los vencidos y toma «_» y «%» como texto", async () => {
    await replaceDocs(a.id, [
      row(a.id, { ...suspended, entityId: "Zz-Ñandú" }),
      row(a.id, { entityId: "ZZ-ÑANDÚ", documentType: "PLACA" }),
      row(a.id, { ...suspended, entityId: "ZZ-VIEJO" }),
      row(a.id, { entityId: "ZZ-VIEJO", expiresAt: dateOnly(-1) }),
      row(a.id, { ...suspended, entityId: "ZZ_1" }),
      row(a.id, { entityId: "ZZA1" }),
      row(a.id, { ...suspended, entityId: "ZZ%" }),
    ]);
    // Solo quedan las entidades con un vigente propio: la que se escribió con otras mayúsculas y «ZZA1» consigo misma.
    expect(await replacedKeys()).toEqual(["vehiculo:zz-ñandú:placa", "vehiculo:zza1:placa"]);
  });
});
