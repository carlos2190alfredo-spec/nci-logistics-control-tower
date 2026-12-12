import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBillingBoard } from "@/lib/server/billing-data";
import { connectTestDb } from "./helpers/db";
import {
  createBasics,
  createTestTenant,
  destroyTestTenant,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/** FIN-03: los viajes ya facturados no ocupan la ventana y ningún viaje sin facturar queda oculto. */
const db = connectTestDb();
let t: TestTenant;
let basics: TenantBasics;

const row = (reference: string, updatedAt: Date) => ({
  tenantId: t.id,
  customerAccountId: basics.customerId,
  serviceTypeId: basics.serviceTypeId,
  reference,
  status: "CLOSED" as const,
  origin: "Colón",
  destination: "Balboa",
  scheduledAt: updatedAt,
  updatedAt,
});

beforeAll(async () => {
  t = await createTestTenant(db);
  basics = await createBasics(db, t.id);
  await db.rateCard.create({
    data: {
      tenantId: t.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      amountMinor: 10_000,
    },
  });
  await db.trip.createMany({
    data: [row("ZZ-VIEJO", new Date("2026-01-05T12:00:00Z"))],
  });
  await db.trip.createMany({
    data: Array.from({ length: 500 }, (_, i) =>
      row(
        `ZZ-F-${String(i).padStart(3, "0")}`,
        new Date(Date.UTC(2026, 5, 1, 0, i)),
      ),
    ),
  });
  const billed = await db.trip.findMany({
    where: { tenantId: t.id, reference: { startsWith: "ZZ-F-" } },
    select: { id: true },
  });
  await db.tripBillingMark.createMany({
    data: billed.map(({ id }) => ({
      tenantId: t.id,
      tripId: id,
      amountMinor: 10_000,
    })),
  });
});

afterAll(async () => {
  await destroyTestTenant(db, t.id);
  await db.$disconnect();
});

describe("«Listo para facturar» con más de 500 viajes cerrados (BD real)", () => {
  it("un viaje antiguo sin facturar sigue apareciendo", async () => {
    const board = await getBillingBoard(t.id);
    expect(board.ready.map((trip) => trip.reference)).toEqual(["ZZ-VIEJO"]);
    expect(board.billedCount).toBe(500);
  });

  it("pagina del más antiguo al más reciente sin dejar ninguno fuera, con totales de todos", async () => {
    await db.trip.createMany({
      data: [1, 2, 3, 4].map((n) =>
        row(`ZZ-NUEVO-${n}`, new Date(Date.UTC(2026, 6, n))),
      ),
    });
    const seen: string[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const board = await getBillingBoard(t.id, { page, pageSize: 2 });
      expect(board).toMatchObject({
        readyCount: 5,
        readyTotalMinor: 50_000,
        pageCount: 3,
        page,
      });
      seen.push(...board.ready.map((trip) => trip.reference));
    }
    expect(seen).toEqual([
      "ZZ-VIEJO",
      "ZZ-NUEVO-1",
      "ZZ-NUEVO-2",
      "ZZ-NUEVO-3",
      "ZZ-NUEVO-4",
    ]);
    // Una página fuera de rango se acota a la última.
    expect((await getBillingBoard(t.id, { page: 99, pageSize: 2 })).page).toBe(
      3,
    );
  });
});
