import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** ADR-087: una carga peligrosa no sale con un conductor, cabezal o cisterna distintos de los aprobados. */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));

import { moduleFeatureKey } from "@/lib/modules";
import { idleActionResult } from "@/lib/server/action-result";
import { checkDispatchGates } from "@/lib/server/dispatch-gates";
import { approveHazmatDispatchAction, createHazmatShipmentAction, transitionHazmatAction, updateHazmatShipmentAction } from "@/lib/server/hazmat-actions";

const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const users: string[] = [];
let tripId: string;
let userId: string;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const crew = { driverCode: "C-HZ", vehicleCode: "V-HZ", tankCode: "T-HZ" };
const order = (values: Record<string, string>) =>
  createHazmatShipmentAction(tenant.slug, idleActionResult, form({ reference: "HZ-1", productName: "Diésel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES", ...values }));
const approvedOrder = (values: Partial<typeof crew>) =>
  db.hazmatShipment.create({
    data: {
      tenantId: tenant.id, tripId, reference: "HZ-AP", productName: "Diésel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
      status: "PROGRAMADA", approvedAt: new Date(), approvedById: userId, ...crew, ...values,
    },
  });
const gates = async () => {
  const [vehicle, equipment, driver] = await Promise.all([
    db.vehicle.findFirstOrThrow({ where: { tenantId: tenant.id, code: "V-HZ" } }),
    db.equipment.findFirstOrThrow({ where: { tenantId: tenant.id, code: "T-HZ" } }),
    db.driver.findFirstOrThrow({ where: { tenantId: tenant.id, code: "C-HZ" } }),
  ]);
  return checkDispatchGates({ tenantId: tenant.id, tripId, serviceType: { code: "X", name: "X" }, vehicle, equipment, driver, now: new Date() });
};

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  const user = await createTestUser(db, "hz-owner");
  userId = user.id;
  users.push(user.id);
  const driver = await db.driver.create({ data: { tenantId: tenant.id, code: "C-HZ", name: "Conductor", license: "L" } });
  const vehicle = await db.vehicle.create({ data: { tenantId: tenant.id, code: "V-HZ", plate: "HZ-1", type: "CABEZAL" } });
  const equipment = await db.equipment.create({ data: { tenantId: tenant.id, code: "T-HZ", type: "CISTERNA" } });
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "HZ-VIAJE",
        origin: "A", destination: "B", scheduledAt: new Date("2027-04-10T12:00:00Z"), status: "ASSIGNED",
        driverId: driver.id, vehicleId: vehicle.id, equipmentId: equipment.id,
      },
    })
  ).id;
  await db.tenantFeature.createMany({ data: [{ tenantId: tenant.id, key: moduleFeatureKey("hazmat"), enabled: true }], skipDuplicates: true });
  session.current = { user: { id: user.id, name: "Dueño" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "TENANT_OWNER" } };
});

beforeEach(async () => {
  await db.hazmatShipment.deleteMany({ where: { tenantId: tenant.id } });
  await db.complianceException.deleteMany({ where: { tenantId: tenant.id } });
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("carga peligrosa y recursos asignados", () => {
  it("con los aprobados sale; con otros no, salvo excepción del viaje", async () => {
    await approvedOrder({});
    expect(await gates()).toMatchObject({ ok: true });
    await db.hazmatShipment.updateMany({ where: { tenantId: tenant.id }, data: { driverCode: "OTRO" } });
    expect(await gates()).toMatchObject({ ok: false, message: expect.stringContaining("HZ-AP: conductor OTRO (asignado: C-HZ)") });
    await db.complianceException.create({
      data: { tenantId: tenant.id, gate: "COMPLIANCE", scope: "TRIP", targetKey: tripId, justification: "Relevo autorizado", approverId: userId },
    });
    expect(await gates()).toMatchObject({ ok: true });
  });

  it("no deja enlazar después de asignar una orden con otros recursos", async () => {
    expect(await order({ tripReference: "HZ-VIAJE", ...crew, vehicleCode: "V-99" })).toMatchObject({
      status: "error",
      message: expect.stringContaining("cabezal V-99 (asignado: V-HZ)"),
    });
    expect(await db.hazmatShipment.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await order({ tripReference: "HZ-VIAJE", ...crew })).toMatchObject({ status: "success" });
  });

  it("tampoco al corregirla, ni al aprobarla si ya quedó distinta", async () => {
    await order({ ...crew, tankCode: "T-99" });
    const shipment = await db.hazmatShipment.findFirstOrThrow({ where: { tenantId: tenant.id } });
    const update = await updateHazmatShipmentAction(
      tenant.slug,
      idleActionResult,
      form({ shipmentId: shipment.id, productName: "Diésel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES", tripReference: "HZ-VIAJE", ...crew, tankCode: "T-99" }),
    );
    expect(update).toMatchObject({ status: "error", message: expect.stringContaining("cisterna T-99") });

    await db.hazmatShipment.update({ where: { id: shipment.id }, data: { tripId, status: "ELEGIBILIDAD_CALCULADA" } });
    expect(await approveHazmatDispatchAction(tenant.slug, idleActionResult, form({ shipmentId: shipment.id }))).toMatchObject({
      status: "error",
      message: expect.stringContaining("cisterna T-99"),
    });
  });
});

describe("quitar la orden de un viaje asignado sin salir", () => {
  const as = (role: "TENANT_OWNER" | "OPERATIONS_MANAGER" | "SAFETY_MANAGER") => {
    session.current = { user: { id: userId, name: "Prueba" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role } };
  };
  const unlink = (shipmentId: string) =>
    updateHazmatShipmentAction(
      tenant.slug,
      idleActionResult,
      form({ shipmentId, productName: "Diésel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES", ...crew }),
    );
  const cancel = (shipmentId: string) =>
    transitionHazmatAction(tenant.slug, idleActionResult, form({ shipmentId, nextStatus: "CANCELADA" }));
  const shipmentNow = (id: string) => db.hazmatShipment.findUniqueOrThrow({ where: { id } });

  afterAll(() => as("TENANT_OWNER"));

  it("quien no aprueba despachos no la desenlaza ni la cancela", async () => {
    await order({ tripReference: "HZ-VIAJE", ...crew });
    const { id } = await db.hazmatShipment.findFirstOrThrow({ where: { tenantId: tenant.id } });
    as("OPERATIONS_MANAGER");
    for (const result of [await unlink(id), await cancel(id)]) {
      expect(result).toMatchObject({ status: "error", message: expect.stringContaining("HZ-VIAJE ya está asignado y no ha salido") });
    }
    expect(await shipmentNow(id)).toMatchObject({ tripId, status: "ORDEN_RECIBIDA" });

    as("SAFETY_MANAGER");
    expect(await unlink(id)).toMatchObject({ status: "success" });
    expect(await shipmentNow(id)).toMatchObject({ tripId: null });
  });

  it("cuando el viaje ya salió, o sin viaje, sigue como antes", async () => {
    as("TENANT_OWNER");
    await order({ tripReference: "HZ-VIAJE", ...crew });
    const { id } = await db.hazmatShipment.findFirstOrThrow({ where: { tenantId: tenant.id } });
    await db.trip.update({ where: { id: tripId }, data: { status: "IN_TRANSIT" } });
    as("OPERATIONS_MANAGER");
    expect(await cancel(id)).toMatchObject({ status: "success" });
    await db.trip.update({ where: { id: tripId }, data: { status: "ASSIGNED" } });
  });
});
