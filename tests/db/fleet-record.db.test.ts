import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Ficha de vehículo y equipo (bloque E): placa del equipo y lo que cuelga del activo, siempre de la propia empresa. */
vi.mock("next/headers", async () => {
  const { currentSession } = await import("./helpers/session");
  return {
    cookies: async () => ({ get: () => (currentSession.token ? { value: currentSession.token } : undefined), set: vi.fn(), delete: vi.fn() }),
    headers: async () => new Headers(),
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

import { idleActionResult } from "@/lib/server/action-result";
import { createEquipmentAction, updateEquipmentAction } from "@/lib/server/fleet-actions";
import { getAssetDocuments, getAssetOrders, getAssetTrips } from "@/lib/server/fleet-record-data";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
let owner: Member;
let otherOwner: Member;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const create = (values: Record<string, string>) => createEquipmentAction(tenant.slug, idleActionResult, form(values));

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basics = await createBasics(db, tenant.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  otherOwner = await createMember(db, other.id, "TENANT_OWNER");
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of [tenant.id, other.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner.userId, otherOwner.userId]);
  await db.$disconnect();
});

describe("placa del equipo", () => {
  it("se guarda normalizada, no se repite en la empresa y otra empresa puede usarla", async () => {
    actAs(owner);
    expect(await create({ code: "CH-1", plate: " rm-1234 " })).toMatchObject({ status: "success" });
    const first = await db.equipment.findFirstOrThrow({ where: { tenantId: tenant.id, code: "CH-1" } });
    expect(first.plate).toBe("RM-1234");
    expect(await create({ code: "CH-2", plate: "RM-1234" })).toMatchObject({ status: "error" });
    expect(await create({ code: "CH-3" })).toMatchObject({ status: "success" });
    expect((await db.equipment.findFirstOrThrow({ where: { tenantId: tenant.id, code: "CH-3" } })).plate).toBeNull();

    actAs(otherOwner);
    expect(await createEquipmentAction(other.slug, idleActionResult, form({ code: "CH-1", plate: "RM-1234" }))).toMatchObject({ status: "success" });
  });

  it("se corrige en la edición, y un envío sin el campo no la borra", async () => {
    actAs(owner);
    const second = await db.equipment.findFirstOrThrow({ where: { tenantId: tenant.id, code: "CH-3" } });
    const update = (values: Record<string, string>) => updateEquipmentAction(tenant.slug, second.id, idleActionResult, form({ type: "Chasis", ...values }));
    expect(await update({ plate: "rm-1234" })).toMatchObject({ status: "error", fieldErrors: { plate: expect.any(String) } });
    expect(await update({ plate: "RM-9999" })).toMatchObject({ status: "success" });
    expect(await update({})).toMatchObject({ status: "success" });
    expect((await db.equipment.findUniqueOrThrow({ where: { id: second.id } })).plate).toBe("RM-9999");
    expect(await update({ plate: "" })).toMatchObject({ status: "success" });
    expect((await db.equipment.findUniqueOrThrow({ where: { id: second.id } })).plate).toBeNull();
  });
});

describe("lo que cuelga del activo", () => {
  it("junta documentos por código o placa, órdenes sin distinguir mayúsculas y viajes de la historia", async () => {
    const [vehicle, replacement] = await Promise.all(
      ["VR-1", "VR-2"].map((code) => db.vehicle.create({ data: { tenantId: tenant.id, code, plate: `P${code}`, type: "CAMION" } })),
    );
    const driver = await db.driver.create({ data: { tenantId: tenant.id, code: "DR-FR", name: "Conductor", license: "L-1" } });
    await db.complianceDocument.createMany({
      data: [
        { tenantId: tenant.id, entityType: "VEHICULO", entityId: "vr-1", documentType: "Seguro", name: "Póliza", status: "VIGENTE", expiresAt: new Date("2001-01-01") },
        { tenantId: tenant.id, entityType: "VEHICULO", entityId: "PVR-1", documentType: "Placa", name: "Registro", status: "VIGENTE" },
        { tenantId: other.id, entityType: "VEHICULO", entityId: "VR-1", documentType: "Seguro", name: "Ajena", status: "VIGENTE" },
      ],
    });
    await db.maintenanceOrder.createMany({
      data: [
        { tenantId: tenant.id, assetType: "VEHICULO", assetCode: " vr-1 ", type: "CORRECTIVO", description: "Mía" },
        { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "VR-10", type: "CORRECTIVO", description: "De otro" },
        { tenantId: other.id, assetType: "VEHICULO", assetCode: "VR-1", type: "CORRECTIVO", description: "Ajena" },
      ],
    });
    const trip = await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "FR-1",
        origin: "Colón", destination: "Balboa", scheduledAt: new Date(), status: "ASSIGNED", vehicleId: replacement.id, driverId: driver.id,
      },
    });
    await db.tripAssignment.create({
      data: { tenantId: tenant.id, tripId: trip.id, vehicleId: vehicle.id, driverId: driver.id, scheduledAt: trip.scheduledAt, active: false },
    });

    const documents = await getAssetDocuments(tenant.id, "VEHICULO", [vehicle.code, vehicle.plate]);
    expect(documents.map((d) => d.name).sort()).toEqual(["Póliza", "Registro"]);
    expect(documents.find((d) => d.name === "Póliza")?.effectiveStatus).toBe("VENCIDO");
    expect((await getAssetOrders(tenant.id, "VEHICULO", vehicle.code)).map((o) => o.description)).toEqual(["Mía"]);
    expect((await getAssetTrips(tenant.id, { vehicleId: vehicle.id })).map((t) => t.reference)).toEqual(["FR-1"]);
    expect(await getAssetTrips(other.id, { vehicleId: vehicle.id })).toEqual([]);
  });
});
