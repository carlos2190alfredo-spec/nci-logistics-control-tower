import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getFinancialLines,
  getTenantProfitability,
} from "@/lib/server/finance-data";
import { connectTestDb } from "./helpers/db";
import {
  createBasics,
  createTestTenant,
  destroyTestTenant,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/** FIN-02: una línea anulada se conserva y se muestra, pero no suma. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basics: TenantBasics;
let tripId: string;

beforeAll(async () => {
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  basics = await createBasics(db, a.id);
  const trip = await db.trip.create({
    data: {
      tenantId: a.id,
      customerAccountId: basics.customerId,
      serviceTypeId: basics.serviceTypeId,
      reference: "ZZ-VOID-1",
      status: "DELIVERED",
      origin: "Colón",
      destination: "Balboa",
      scheduledAt: new Date(),
    },
  });
  tripId = trip.id;
  const line = {
    tenantId: a.id,
    tripId,
    kind: "INGRESO" as const,
    category: "TARIFA_BASE" as const,
  };
  await db.tripFinancialEntry.create({ data: { ...line, amount: "500.75" } });
  await db.tripFinancialEntry.create({
    data: {
      ...line,
      amount: "5000",
      voidedAt: new Date(),
      voidReason: "Monto mal escrito",
    },
  });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await db.$disconnect();
});

describe("líneas anuladas (BD real)", () => {
  it("la rentabilidad (pantalla, PDF y CSV salen de aquí) no las suma", async () => {
    const report = await getTenantProfitability(a.id);
    expect(report.total.revenue).toBe(500.75);
    expect(report.trips.map((trip) => trip.summary.revenue)).toEqual([500.75]);
  });

  it("el listado las muestra con su motivo, solo al tenant dueño", async () => {
    const own = await getFinancialLines(a.id, { tripId, skip: 0, take: 10 });
    expect(own.total).toBe(2);
    expect(
      own.lines
        .filter((line) => line.voidedAt)
        .map((line) => [line.amount, line.voidReason]),
    ).toEqual([[5000, "Monto mal escrito"]]);
    expect(
      (await getFinancialLines(b.id, { tripId, skip: 0, take: 10 })).total,
    ).toBe(0);
  });
});
