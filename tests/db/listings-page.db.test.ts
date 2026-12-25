import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getCompliancePage } from "@/lib/server/compliance-data";
import { getContainerCounts, getContainersPage } from "@/lib/server/container-data";
import { getHazmatCounts, getHazmatPage } from "@/lib/server/hazmat-data";
import { LIST_PAGE_SIZE } from "@/lib/pagination/parse";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** Listados de contenedores, carga peligrosa y cumplimiento por páginas (ADR-069), contra PostgreSQL real. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
const NOW = new Date("2026-12-23T17:00:00Z");
const day = (offset: number) => new Date(Date.UTC(2026, 11, 23 + offset, 12));

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);

  // 45 contenedores con la MISMA fecha límite y de creación: el orden solo lo decide el desempate por id.
  // 1 cargo acumulándose y 1 en riesgo, ambos con la fecha límite más lejana (quedan en la última página).
  const same = { tenantId: a.id, operationType: "IMPORTACION" as const, returnDeadline: day(10), createdAt: day(-30) };
  await db.container.createMany({
    data: [
      ...Array.from({ length: 41 }, (_, i) => ({ ...same, reference: `ZZ-CT-${i}` })),
      { ...same, reference: "ZZ-CT-CERRADO", status: "EXPEDIENTE_CERRADO" as const, availableAt: day(-20), demurrageFreeDays: 1 },
      { ...same, reference: "ZZ-CT-ANULADO", status: "CANCELADO" as const, availableAt: day(-20), demurrageFreeDays: 1 },
      { ...same, reference: "ZZ-CT-ACUMULA", returnDeadline: day(20), availableAt: day(-20), demurrageFreeDays: 1 },
      { ...same, reference: "ZZ-CT-RIESGO", returnDeadline: day(20), availableAt: day(-1), demurrageFreeDays: 3 },
    ],
  });
  await db.container.create({ data: { tenantId: b.id, reference: "ZZ-CT-AJENO", operationType: "IMPORTACION" } });

  // 43 órdenes a la misma hora: 40 activas sin verificar, 1 que no cumple, 1 cerrada y 1 anulada.
  const order = { tenantId: a.id, productName: "Diesel", createdAt: day(-30) };
  await db.hazmatShipment.createMany({
    data: [
      ...Array.from({ length: 40 }, (_, i) => ({ ...order, reference: `ZZ-HZ-${i}` })),
      { ...order, reference: "ZZ-HZ-NOCUMPLE", complianceState: "NO_CUMPLE" as const },
      { ...order, reference: "ZZ-HZ-CERRADA", status: "EXPEDIENTE_CERRADO" as const, complianceState: "CUMPLE" as const },
      { ...order, reference: "ZZ-HZ-ANULADA", status: "CANCELADA" as const, complianceState: "REQUIERE_APROBACION" as const },
    ],
  });
  await db.hazmatShipment.create({ data: { tenantId: b.id, reference: "ZZ-HZ-AJENO", productName: "Diesel" } });

  // 40 vigentes sin fecha, más: 1 vencido que bloquea (página 1), 1 pendiente sin fecha y, sobre la misma entidad,
  // un anterior suspendido y su reemplazo vigente (deciden las acciones aunque caigan en páginas distintas).
  const doc = { tenantId: a.id, entityType: "VEHICULO" as const, documentType: "Placa", name: "Placa", createdAt: day(-30) };
  await db.complianceDocument.createMany({
    data: [
      ...Array.from({ length: 40 }, (_, i) => ({ ...doc, entityId: `ZZ-V-${i}`, status: "VIGENTE" as const })),
      { ...doc, entityId: "ZZ-VENCIDO", status: "VIGENTE" as const, expiresAt: day(-5), blocksDispatch: true },
      { ...doc, entityId: "ZZ-PEND", status: "PENDIENTE" as const },
      { ...doc, entityId: "ZZ-REEMPLAZADO", status: "SUSPENDIDO" as const, expiresAt: day(1) },
      // Registrado mucho antes: queda al final del orden, en otra página que el suspendido.
      { ...doc, entityId: "ZZ-REEMPLAZADO", status: "VIGENTE" as const, createdAt: day(-60) },
    ],
  });
  await db.complianceDocument.create({
    data: { tenantId: b.id, entityType: "VEHICULO", entityId: "ZZ-AJENO", documentType: "Placa", name: "Placa" },
  });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

async function walk<T extends { ids: string[]; pageCount: number }>(load: (page: number) => Promise<T>) {
  const first = await load(1);
  const seen = [...first.ids];
  for (let page = 2; page <= first.pageCount; page += 1) seen.push(...(await load(page)).ids);
  return { first, seen };
}

describe("contenedores por páginas", () => {
  const load = async (page: number, tenant = a) => {
    const result = await getContainersPage(tenant.id, page, NOW);
    return { ...result, ids: result.rows.map((row) => row.id) };
  };

  it("recorre todos sin repetir y con el orden desempatado", async () => {
    const { first, seen } = await walk(load);
    expect(first).toMatchObject({ page: 1, pageCount: 3, total: 45, pageSize: LIST_PAGE_SIZE });
    const expected = await db.container.findMany({
      where: { tenantId: a.id },
      orderBy: [{ returnDeadline: "asc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    expect(seen).toEqual(expected.map((row) => row.id));
  });

  it("los contadores son de la empresa, no de la página", async () => {
    const counts = await getContainerCounts(a.id, NOW);
    expect(counts).toEqual({ total: 45, active: 43, atRisk: 1, accruing: 1 });
    expect((await load(1)).counts).toEqual(counts);
    expect((await load(3)).counts).toEqual(counts);
  });

  it("una página fuera de rango muestra la última y cada empresa solo ve lo suyo", async () => {
    const last = await load(99);
    expect(last).toMatchObject({ page: 3 });
    expect(last.rows).toHaveLength(5);
    const other = await load(1, b);
    expect(other.rows.map((row) => row.reference)).toEqual(["ZZ-CT-AJENO"]);
    expect(other.counts).toEqual({ total: 1, active: 1, atRisk: 0, accruing: 0 });
  });
});

describe("carga peligrosa por páginas", () => {
  const load = async (page: number, tenant = a) => {
    const result = await getHazmatPage(tenant.id, page);
    return { ...result, ids: result.rows.map((row) => row.id) };
  };

  it("recorre todas sin repetir y los contadores son de la empresa", async () => {
    const { first, seen } = await walk(load);
    expect(first).toMatchObject({ page: 1, pageCount: 3, total: 43, pageSize: LIST_PAGE_SIZE });
    expect(new Set(seen).size).toBe(43);
    const counts = { total: 43, active: 41, blocked: 1, needsReview: 41 };
    expect(await getHazmatCounts(a.id)).toEqual(counts);
    expect((await load(3)).counts).toEqual(counts);
  });

  it("una página fuera de rango muestra la última y cada empresa solo ve lo suyo", async () => {
    expect((await load(99)).page).toBe(3);
    const other = await load(1, b);
    expect(other.rows.map((row) => row.reference)).toEqual(["ZZ-HZ-AJENO"]);
    expect(other.counts.total).toBe(1);
  });
});

describe("cumplimiento por páginas", () => {
  const load = async (page: number, tenant = a) => {
    const result = await getCompliancePage(tenant.id, page, NOW);
    return { ...result, ids: result.rows.map((row) => row.id) };
  };

  it("recorre todos sin repetir, con lo que vence primero en la página 1", async () => {
    const { first, seen } = await walk(load);
    expect(first).toMatchObject({ page: 1, pageCount: 3, total: 44, pageSize: LIST_PAGE_SIZE });
    expect(new Set(seen).size).toBe(44);
    expect(first.rows[0]).toMatchObject({ entityId: "ZZ-VENCIDO", effectiveStatus: "VENCIDO", daysUntilExpiry: -5 });
    expect(first.rows[1]).toMatchObject({ entityId: "ZZ-REEMPLAZADO", effectiveStatus: "SUSPENDIDO" });
  });

  it("semáforo y contadores se calculan sobre todos, desde cualquier página", async () => {
    const third = await load(3);
    expect(third).toMatchObject({ light: "ROJO", blockingCount: 1, unverified: 1 });
    expect(third.counts).toMatchObject({ VIGENTE: 41, VENCIDO: 1, PENDIENTE: 1, SUSPENDIDO: 1 });
  });

  it("sabe qué entidad ya tiene un documento vigente aunque esté en otra página", async () => {
    const first = await load(1);
    const third = await load(3);
    expect(first.rows.filter((row) => row.entityId === "ZZ-REEMPLAZADO").map((row) => row.status)).toEqual(["SUSPENDIDO"]);
    expect(third.rows.some((row) => row.entityId === "ZZ-REEMPLAZADO" && row.status === "VIGENTE")).toBe(true);
    expect(first.replaced.has("vehiculo:zz-reemplazado:placa")).toBe(true);
  });

  it("una página fuera de rango muestra la última y cada empresa solo ve lo suyo", async () => {
    expect((await load(99)).page).toBe(3);
    const other = await load(1, b);
    expect(other.rows.map((row) => row.entityId)).toEqual(["ZZ-AJENO"]);
    expect(other).toMatchObject({ total: 1, unverified: 1 });
  });
});
