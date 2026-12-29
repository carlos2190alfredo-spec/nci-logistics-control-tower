import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkExposure, LINK_PARENTS, precheckData, TENANT_LINKS, type Finding } from "../../scripts/lib/db-integrity";
import { connectTestDb } from "./helpers/db";
import {
  createBasics,
  createTestTenant,
  createTestUser,
  destroyTestTenant,
  destroyTestUsers,
  sweepStaleTestTenants,
  type TenantBasics,
  type TestTenant,
} from "./helpers/tenants";

/** DB-07, DB-08 y DB-09 (lote 8): lo que la base garantiza aunque una consulta del código se equivoque. */
const db = connectTestDb();
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;
let tripA: string;
let vehicleA: string;
let vehicleB: string;
let driverA: string;
let driverB: string;
const userIds: string[] = [];

const tripData = (reference: string, overrides: Record<string, unknown> = {}) => ({
  tenantId: a.id,
  customerAccountId: basicsA.customerId,
  serviceTypeId: basicsA.serviceTypeId,
  reference,
  status: "CONFIRMED" as const,
  origin: "Colón",
  destination: "Balboa",
  scheduledAt: new Date(),
  ...overrides,
});

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  tripA = (await db.trip.create({ data: tripData("INT-1") })).id;
  const unit = (tenantId: string) => db.vehicle.create({ data: { tenantId, code: "INT-V", plate: `INT-${tenantId.slice(0, 8)}`, type: "CAMION" } });
  const person = (tenantId: string) => db.driver.create({ data: { tenantId, code: "INT-D", name: "X", license: "L" } });
  [vehicleA, vehicleB] = [(await unit(a.id)).id, (await unit(b.id)).id];
  [driverA, driverB] = [(await person(a.id)).id, (await person(b.id)).id];
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, userIds);
  await db.$disconnect();
});

describe("RLS en todas las tablas (DB-09)", () => {
  it("ninguna tabla de `public` queda sin RLS, tampoco las futuras", async () => {
    const open = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename::text FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity ORDER BY 1`;
    expect(open.map((row) => row.tablename)).toEqual([]);
  });
});

describe("unicidades en la base (DB-07)", () => {
  it("una cuenta no puede quedar en dos fichas de conductor de la misma empresa; sin cuenta, las que haga falta", async () => {
    const account = await createTestUser(db, "unico");
    userIds.push(account.id);
    await db.driver.update({ where: { id: driverA }, data: { userId: account.id } });
    await expect(db.driver.create({ data: { tenantId: a.id, code: "INT-D2", name: "Y", license: "L2", userId: account.id } })).rejects.toThrow(/Unique constraint/);
    await db.driver.create({ data: { tenantId: a.id, code: "INT-D3", name: "Z", license: "L3" } });
    await db.driver.create({ data: { tenantId: b.id, code: "INT-D4", name: "W", license: "L4", userId: account.id } });
  });

  it("una persona tiene un solo rol por empresa", async () => {
    const account = await createTestUser(db, "rol");
    userIds.push(account.id);
    await db.tenantMembership.create({ data: { tenantId: a.id, userId: account.id, role: "DRIVER" } });
    await expect(db.tenantMembership.create({ data: { tenantId: a.id, userId: account.id, role: "DISPATCHER" } })).rejects.toThrow(/Unique constraint/);
    await db.tenantMembership.create({ data: { tenantId: b.id, userId: account.id, role: "DISPATCHER" } });
  });
});

describe("la base no mezcla empresas (DB-08)", () => {
  const rejected = /otra empresa/;

  it.each<[string, () => Record<string, unknown>]>([
    ["un cliente ajeno", () => ({ customerAccountId: basicsB.customerId })],
    ["un tipo de servicio ajeno", () => ({ serviceTypeId: basicsB.serviceTypeId })],
    ["un vehículo ajeno", () => ({ vehicleId: vehicleB })],
    ["un conductor ajeno", () => ({ driverId: driverB })],
  ])("un viaje no puede apuntar a %s", async (_label, foreign) => {
    await expect(db.trip.create({ data: tripData(`INT-${Math.random()}`, foreign()) })).rejects.toThrow(rejected);
  });

  it("tampoco al modificarlo", async () => {
    await expect(db.trip.update({ where: { id: tripA }, data: { vehicleId: vehicleB } })).rejects.toThrow(rejected);
    await db.trip.update({ where: { id: tripA }, data: { vehicleId: vehicleA, driverId: driverA } });
  });

  it("asignación, línea financiera y documento tampoco cruzan", async () => {
    await expect(
      db.tripAssignment.create({ data: { tenantId: a.id, tripId: tripA, vehicleId: vehicleA, driverId: driverB, scheduledAt: new Date() } }),
    ).rejects.toThrow(rejected);
    await expect(
      db.tripFinancialEntry.create({ data: { tenantId: b.id, tripId: tripA, kind: "INGRESO", category: "TARIFA_BASE", amount: "1" } }),
    ).rejects.toThrow(rejected);
    await expect(
      db.document.create({ data: { tenantId: b.id, tripId: tripA, filename: "x.pdf", mimeType: "application/pdf", sizeBytes: 1, bucket: "b", objectKey: "k" } }),
    ).rejects.toThrow(rejected);
  });

  it("no admite importes negativos", async () => {
    await expect(
      db.tripFinancialEntry.create({ data: { tenantId: a.id, tripId: tripA, kind: "INGRESO", category: "TARIFA_BASE", amount: "-1" } }),
    ).rejects.toThrow(/check constraint|amount_not_negative/i);
  });
});

describe("chequeo previo y posterior de la migración (solo lectura)", () => {
  it("cuenta filas cruzadas que las restricciones rechazarían, y no encuentra tablas abiertas", async () => {
    const before = await precheckData(db);
    const rolledBack = new Error("deshacer");
    let during: Finding[] = [];
    await expect(
      db.$transaction(async (tx) => {
        // Simula una base anterior a la migración: sin disparadores en esta transacción.
        await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
        await tx.trip.create({ data: tripData("INT-CRUZADO", { vehicleId: vehicleB }) });
        during = await precheckData(tx);
        throw rolledBack;
      }),
    ).rejects.toBe(rolledBack);
    const rows = (findings: Finding[]) => findings.find((finding) => finding.check === "trips.vehicle_id de otra empresa")!.rows;
    expect(rows(during)).toBe(rows(before) + 1);
    expect((await checkExposure(db)).tablesWithoutRls).toEqual([]);
  });

  it("corre antes de migrar: salta las columnas que la migración pendiente todavía no creó", async () => {
    const rolledBack = new Error("deshacer");
    let during: Finding[] = [];
    await expect(
      db.$transaction(async (tx) => {
        // Simula la base anterior: sin una columna que ya figura en TENANT_LINKS. El ROLLBACK la devuelve.
        await tx.$executeRawUnsafe("ALTER TABLE file_attachments DROP COLUMN container_id CASCADE");
        during = await precheckData(tx);
        throw rolledBack;
      }),
    ).rejects.toBe(rolledBack);
    const checks = during.map((finding) => finding.check);
    expect(checks).not.toContain("file_attachments.container_id de otra empresa");
    expect(checks).toContain("file_attachments.trip_id de otra empresa");
  });
});

describe("ninguna referencia entre empresas queda sin vigilar (DB-08)", () => {
  it("cada columna que apunta a otra tabla de la empresa tiene su disparador", async () => {
    // Los recibos anotan también intentos rechazados (incluido un id ajeno): no se vigilan.
    const receipts = ["offline_command_receipts.trip_id", "offline_command_receipts.driver_id", "attachment_receipts.file_attachment_id"];
    const columns = await db.$queryRawUnsafe<{ link: string }[]>(
      `SELECT c.table_name || '.' || c.column_name AS link FROM information_schema.columns c
       WHERE c.table_schema = 'public' AND c.column_name = ANY($1)
         AND EXISTS (SELECT 1 FROM information_schema.columns t WHERE t.table_schema = 'public' AND t.table_name = c.table_name AND t.column_name = 'tenant_id')`,
      Object.keys(LINK_PARENTS),
    );
    const listed = Object.entries(TENANT_LINKS).flatMap(([table, names]) => names.map((name) => `${table}.${name}`));
    expect(columns.map((row) => row.link).filter((link) => !receipts.includes(link)).sort()).toEqual(listed.sort());

    const triggers = await db.$queryRawUnsafe<{ definition: string; table: string }[]>(
      `SELECT c.relname::text AS table, pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal`,
    );
    const guarded = new Set(
      triggers.flatMap(({ table, definition }) =>
        [...definition.split("nci_same_tenant(")[1]?.matchAll(/'(\w+)', '\w+'/g) ?? []].map((match) => `${table}.${match[1]}`),
      ),
    );
    expect(listed.filter((link) => !guarded.has(link))).toEqual([]);
  });

  it("rechaza un evento y una parada que apunten al viaje de otra empresa", async () => {
    await expect(db.tripEvent.create({ data: { tenantId: b.id, tripId: tripA, toStatus: "CONFIRMED" } })).rejects.toThrow(/otra empresa/);
    await expect(db.tripStop.create({ data: { tenantId: b.id, tripId: tripA, type: "PICKUP", sequence: 1, addressText: "x" } })).rejects.toThrow(/otra empresa/);
  });
});

describe("estado de la flota (DB-08)", () => {
  it("solo admite los estados que la aplicación escribe", async () => {
    await db.driver.update({ where: { id: driverA }, data: { status: "OFF_DUTY" } });
    await db.driver.update({ where: { id: driverA }, data: { status: "AVAILABLE" } });
    await expect(db.vehicle.update({ where: { id: vehicleA }, data: { status: "OTRO" } })).rejects.toThrow();
    await expect(db.driver.update({ where: { id: driverA }, data: { status: "OTRO" } })).rejects.toThrow();
    await expect(db.equipment.create({ data: { tenantId: a.id, code: "INT-E", type: "CHASIS", status: "OTRO" } })).rejects.toThrow();
  });
});
