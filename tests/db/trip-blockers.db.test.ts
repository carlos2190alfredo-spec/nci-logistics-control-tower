import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";
import { getTripsBlockers, type BlockerTrip } from "@/lib/server/compliance-data";

/** La tarjeta del viaje nombra los mismos documentos que frenan la asignación: unidades, empresa, cliente y contenedor. */
const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const users: string[] = [];
let approverId: string;
const NOW = new Date("2027-06-01T15:00:00Z");
const expired = new Date("2027-01-01T00:00:00Z");

const document = (entityType: "CONDUCTOR" | "CLIENTE" | "CONTENEDOR" | "EQUIPO" | "TENANT", entityId: string, name: string) =>
  db.complianceDocument.create({
    data: { tenantId: tenant.id, entityType, entityId, documentType: "PERMISO", name, status: "VIGENTE", expiresAt: expired, blocksDispatch: true },
  });

let view: BlockerTrip;

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  const user = await createTestUser(db, "blk-aprueba");
  approverId = user.id;
  users.push(user.id);
  const customer = await db.customerAccount.findUniqueOrThrow({ where: { id: basics.customerId } });
  const trip = await db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "BLK-1",
      origin: "A", destination: "B", scheduledAt: NOW, status: "ASSIGNED",
    },
  });
  await db.container.create({
    data: { tenantId: tenant.id, tripId: trip.id, reference: "BLK-CONT", containerNumber: "NCIU0000001", operationType: "IMPORTACION" },
  });
  view = {
    id: trip.id,
    status: trip.status,
    driver: { code: "C-BLK" },
    vehicle: { code: "V-BLK", plate: "BLK-1" },
    equipment: { code: "E-BLK" },
    customerAccount: { code: customer.code, name: customer.name },
    serviceRequest: null,
  };
  await document("CONDUCTOR", "c-blk", "Licencia");
  await document("EQUIPO", "E-BLK", "Revisado");
  await document("CLIENTE", customer.name, "Contrato");
  await document("CONTENEDOR", "nciu0000001", "Manifiesto");
  await document("CONDUCTOR", "OTRO", "Ajeno");
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

const texts = async (trip: BlockerTrip) => (await getTripsBlockers(tenant.id, [trip], NOW)).get(trip.id) ?? [];

describe("documentos que frenan un viaje", () => {
  it("nombra los de sus unidades, cliente y contenedor, y no los de otros", async () => {
    const rows = await texts(view);
    expect(rows.map((row) => row.text).sort()).toEqual([
      expect.stringContaining("Contrato"),
      "Licencia (c-blk): vencido",
      "Manifiesto (nciu0000001): vencido",
      "Revisado (E-BLK): vencido",
    ]);
    expect(rows.every((row) => !row.exempt)).toBe(true);
  });

  it("una excepción del activo cubre solo los de las unidades", async () => {
    const exception = await db.complianceException.create({
      data: { tenantId: tenant.id, gate: "COMPLIANCE", scope: "ASSET", targetKey: "CONDUCTOR:C-BLK", justification: "Trámite", approverId },
    });
    const rows = await texts(view);
    expect(rows.filter((row) => row.exempt).map((row) => row.text).sort()).toEqual(["Licencia (c-blk): vencido", "Revisado (E-BLK): vencido"]);
    expect(rows.filter((row) => !row.exempt)).toHaveLength(2);
    await db.complianceException.delete({ where: { id: exception.id } });
  });

  it("no revisa viajes entregados ni mezcla empresas", async () => {
    expect(await texts({ ...view, status: "DELIVERED" })).toEqual([]);
    const other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    try {
      expect((await getTripsBlockers(other.id, [view], NOW)).size).toBe(0);
    } finally {
      await destroyTestTenant(db, other.id);
    }
  });
});
