import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TripStatus } from "@/generated/prisma";
import { getTenantActiveTripsPage, getTenantDispatchBoard, LIST_PAGE_SIZE } from "@/lib/server/tenant-dashboard-data";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Lista de viajes activos paginada (ADR-069) contra PostgreSQL real: totales, orden total y aislamiento. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let ids: string[] = [];
let foreign: { id: string; reference: string };

const viewer = (t: TestTenant, role: Parameters<typeof getTenantActiveTripsPage>[0]["role"] = "TENANT_OWNER") => ({ tenantId: t.id, role });
const load = (options: Partial<Parameters<typeof getTenantActiveTripsPage>[1]> = {}, t = a) =>
  getTenantActiveTripsPage(viewer(t), { page: null, phase: null, ...options });

async function trip(t: TestTenant, basics: TenantBasics, reference: string, status: TripStatus, scheduledAt: Date) {
  return db.trip.create({
    data: {
      tenantId: t.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference,
      status,
      origin: "Colón",
      destination: "Balboa",
      scheduledAt,
      events: { create: { tenantId: t.id, toStatus: status, reason: "motivo interno" } },
    },
  });
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  const basicsA = await createBasics(db, a.id);
  const basicsB = await createBasics(db, b.id);
  // 45 activos, todos a la MISMA hora: el orden solo lo decide el desempate por id. Más 2 terminales.
  const sameTime = new Date("2026-12-24T12:00:00Z");
  for (let n = 1; n <= 45; n += 1) {
    await trip(a, basicsA, `ZZ-PAG-${String(n).padStart(2, "0")}`, n <= 23 ? "CONFIRMED" : "ASSIGNED", sameTime);
  }
  await trip(a, basicsA, "ZZ-PAG-CERRADO", "CLOSED", sameTime);
  await trip(a, basicsA, "ZZ-PAG-ANULADO", "CANCELLED", sameTime);
  foreign = await trip(b, basicsB, "ZZ-PAG-AJENO", "CONFIRMED", new Date("2026-01-01T00:00:00Z"));
  const rows = await db.trip.findMany({
    where: { tenantId: a.id, status: { notIn: ["CLOSED", "CANCELLED"] } },
    orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  ids = rows.map((row) => row.id);
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("viajes activos paginados (BD real)", () => {
  it("los totales son los de la empresa y las páginas recorren todos los viajes sin repetir", async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const result = await load({ page });
      expect(result).toMatchObject({ page, pageCount: 3, pageSize: LIST_PAGE_SIZE, total: 45, totalActive: 45 });
      expect(result.phaseCounts).toMatchObject({ por_asignar: 23, asignado: 22, en_ruta: 0 });
      seen.push(...result.trips.map((row) => row.id));
    }
    expect(seen).toEqual(ids);
  });

  it("una página fuera de rango muestra la última", async () => {
    const result = await load({ page: 99 });
    expect(result.page).toBe(3);
    expect(result.trips).toHaveLength(5);
  });

  it("la fase filtra en la base y pagina sobre su propio total", async () => {
    const result = await load({ phase: "por_asignar", page: 2 });
    expect(result).toMatchObject({ total: 23, totalActive: 45, pageCount: 2 });
    expect(result.trips).toHaveLength(3);
    expect(result.trips.every((row) => row.status === "CONFIRMED")).toBe(true);
  });

  it("un viaje enlazado por id o por referencia abre la página donde está", async () => {
    for (const position of [0, 19, 20, 44]) {
      const byId = await load({ tripId: ids[position] });
      expect(byId.page).toBe(Math.floor(position / LIST_PAGE_SIZE) + 1);
      expect(byId.trips.map((row) => row.id)).toContain(ids[position]);
    }
    const target = await db.trip.findUniqueOrThrow({ where: { id: ids[41]! } });
    const byReference = await load({ reference: target.reference });
    expect(byReference.page).toBe(3);
    // La página escrita en la URL manda sobre el enlace.
    expect((await load({ page: 1, tripId: ids[44] })).page).toBe(1);
  });

  it("un id ajeno, inventado, mal formado o fuera del filtro cae en la primera página y no trae nada de otra empresa", async () => {
    for (const options of [{ tripId: foreign.id }, { tripId: "11111111-1111-4111-8111-111111111111" }, { tripId: "x' OR 1=1" }, { reference: foreign.reference }]) {
      const result = await load(options);
      expect(result.page).toBe(1);
      expect(result.total).toBe(45);
      expect(result.trips.map((row) => row.id)).not.toContain(foreign.id);
    }
    const otherPhase = await load({ phase: "por_asignar", tripId: (await db.trip.findFirstOrThrow({ where: { tenantId: a.id, status: "ASSIGNED" } })).id });
    expect(otherPhase.page).toBe(1);
    expect((await load({}, b)).total).toBe(1);
  });

  it("el motivo interno sigue oculto para el despachador", async () => {
    const dispatcher = await getTenantActiveTripsPage(viewer(a, "DISPATCHER"), { page: 1, phase: null });
    expect(dispatcher.trips.flatMap((row) => row.events.map((event) => event.reason))).toEqual(Array(20).fill(null));
    expect((await load({ page: 1 })).trips[0]!.events[0]!.reason).toBe("motivo interno");
    await expect(getTenantActiveTripsPage(viewer(a, "DRIVER"), { page: 1, phase: null })).rejects.toThrow("no tiene acceso");
  });

  it("el tablero trae el total real por columna y como mucho la primera página de cada fase", async () => {
    const board = await getTenantDispatchBoard(viewer(a));
    expect(board.totalActive).toBe(45);
    for (const key of ["por_asignar", "asignado"] as const) {
      const column = board.columns[key];
      expect(column.total).toBe(key === "por_asignar" ? 23 : 22);
      const firstPage = await load({ phase: key, page: 1 });
      expect(column.trips.map((row) => row.id)).toEqual(firstPage.trips.map((row) => row.id));
    }
    expect(board.columns.en_ruta).toEqual({ total: 0, trips: [] });
  });
});
