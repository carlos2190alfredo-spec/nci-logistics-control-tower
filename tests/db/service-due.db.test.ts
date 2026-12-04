import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getServicesDue } from "@/lib/server/maintenance-data";
import { connectTestDb } from "./helpers/db";
import { createTestTenant, destroyTestTenant, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** «Servicios por vencer» contra PostgreSQL real (ADR-045): consulta acotada al tenant y reglas con datos reales. */
const db = connectTestDb();
const tenants: TestTenant[] = [];
const NOW = new Date("2026-12-04T17:00:00Z");

type OrderInput = {
  assetCode: string;
  type?: "PREVENTIVO" | "CORRECTIVO" | "INSPECCION";
  status?: "PROGRAMADO" | "EN_PROGRESO" | "COMPLETADO" | "CANCELADO";
  createdAt?: Date;
  completedAt?: Date | null;
  odometerKm?: number | null;
  nextServiceAt?: Date | null;
  nextServiceKm?: number | null;
};

async function order(tenantId: string, input: OrderInput) {
  return db.maintenanceOrder.create({
    data: {
      tenantId,
      assetType: "VEHICULO",
      assetCode: input.assetCode,
      type: input.type ?? "PREVENTIVO",
      status: input.status ?? "COMPLETADO",
      description: "Servicio de prueba",
      createdAt: input.createdAt ?? new Date("2026-06-01T00:00:00Z"),
      completedAt: input.completedAt === undefined ? new Date("2026-06-02T00:00:00Z") : input.completedAt,
      odometerKm: input.odometerKm ?? null,
      nextServiceAt: input.nextServiceAt ?? null,
      nextServiceKm: input.nextServiceKm ?? null,
    },
  });
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
});

afterAll(async () => {
  for (const tenant of tenants) await destroyTestTenant(db, tenant.id);
  await db.$disconnect();
});

describe("servicios por vencer (BD real)", () => {
  it("lista vencidos y por vencer del tenant, ignora lejanos y cubiertos por una orden abierta", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await order(t.id, { assetCode: "VH-VENCIDO", nextServiceAt: new Date("2026-12-01T00:00:00Z"), odometerKm: 90_000, nextServiceKm: 100_000 });
    await order(t.id, { assetCode: "VH-PRONTO", nextServiceAt: new Date("2026-12-20T00:00:00Z") });
    await order(t.id, { assetCode: "VH-LEJANO", nextServiceAt: new Date("2027-06-01T00:00:00Z") });
    await order(t.id, { assetCode: "VH-CUBIERTO", nextServiceAt: new Date("2026-11-01T00:00:00Z") });
    await order(t.id, { assetCode: "VH-CUBIERTO", status: "PROGRAMADO", completedAt: null, createdAt: new Date("2026-11-20T00:00:00Z") });

    const due = await getServicesDue(t.id, NOW);
    expect(due.map((d) => `${d.assetCode}:${d.state}`)).toEqual(["VH-VENCIDO:overdue", "VH-PRONTO:due_soon"]);
    expect(due[0]).toMatchObject({ daysLeft: -3, dueKm: 100_000, lastKm: 90_000 });
  });

  it("nunca mezcla activos ni órdenes de otra empresa con el mismo código", async () => {
    const a = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    const b = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(a, b);
    await order(a.id, { assetCode: "VH-1", nextServiceAt: new Date("2026-12-01T00:00:00Z") });
    // En B el mismo código tiene su servicio al día y una orden abierta posterior: no debe cubrir ni alterar el aviso de A.
    await order(b.id, { assetCode: "VH-1", nextServiceAt: new Date("2027-08-01T00:00:00Z") });
    await order(b.id, { assetCode: "VH-1", status: "PROGRAMADO", completedAt: null, createdAt: new Date("2026-11-20T00:00:00Z") });

    expect((await getServicesDue(a.id, NOW)).map((d) => d.assetCode)).toEqual(["VH-1"]);
    expect(await getServicesDue(b.id, NOW)).toEqual([]);
  });

  it("una preventiva completada después cierra el aviso y la consulta ignora correctivas abiertas y canceladas", async () => {
    const t = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    tenants.push(t);
    await order(t.id, { assetCode: "VH-HECHO", nextServiceAt: new Date("2026-11-01T00:00:00Z") });
    await order(t.id, { assetCode: "VH-HECHO", createdAt: new Date("2026-11-20T00:00:00Z"), completedAt: new Date("2026-12-02T00:00:00Z"), odometerKm: 110_000 });
    await order(t.id, { assetCode: "VH-CORRECTIVA", nextServiceAt: new Date("2026-11-01T00:00:00Z") });
    await order(t.id, { assetCode: "VH-CORRECTIVA", type: "CORRECTIVO", status: "EN_PROGRESO", completedAt: null, createdAt: new Date("2026-11-25T00:00:00Z") });
    await order(t.id, { assetCode: "VH-CANCELADA", nextServiceAt: new Date("2026-11-01T00:00:00Z") });
    await order(t.id, { assetCode: "VH-CANCELADA", status: "CANCELADO", completedAt: null, createdAt: new Date("2026-11-25T00:00:00Z") });

    expect((await getServicesDue(t.id, NOW)).map((d) => d.assetCode)).toEqual(["VH-CANCELADA", "VH-CORRECTIVA"]);
  });

  it("un tenant sin órdenes devuelve una lista vacía", async () => {
    const t = await createTestTenant(db, { planCode: "STARTER" });
    tenants.push(t);
    expect(await getServicesDue(t.id, NOW)).toEqual([]);
  });
});
