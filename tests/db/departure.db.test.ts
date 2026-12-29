import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * La salida de un viaje repite lo revisado al asignar (documentos, taller y carga peligrosa), con señal y al sincronizar
 * lo hecho sin señal: lo que cambia después de asignar no deja salir, y lo que mandó el conductor no se pierde ni se
 * duplica. La tarjeta del viaje nombra lo mismo.
 */
const session = vi.hoisted(() => ({ current: null as unknown }));
const notices = vi.hoisted(() => [] as { recipient: string; subject: string; body: string }[]);
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/providers/notifications", () => ({
  sendLocalNotification: vi.fn(async (message: { recipient: string; subject: string; body: string }) => void notices.push(message)),
}));
vi.mock("@/lib/server/tracking-notify", () => ({ notifyTrackingMilestone: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { transitionTripAction } from "@/lib/server/actions";
import { getTripsBlockers } from "@/lib/server/compliance-data";
import { departureProblem } from "@/lib/server/departure-problem";
import { processOfflineBatch } from "@/lib/server/offline-sync";
import type { OfflineCommand } from "@/lib/offline/protocol";

const db = connectTestDb();
let tenant: TestTenant;
let basics: TenantBasics;
const users: string[] = [];
let userId: string;
let driverId: string;
let vehicleId: string;
let equipmentId: string;
let n = 0;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

async function trip(status: "DRIVER_CONFIRMED" | "LOADING_OR_PICKUP" = "DRIVER_CONFIRMED") {
  n += 1;
  return db.trip.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: `SAL-${n}`,
      origin: "A", destination: "B", scheduledAt: new Date("2027-05-01T12:00:00Z"), status, driverId, vehicleId, equipmentId,
    },
  });
}
const order = (tripId: string, values: { approved: boolean; driverCode?: string }) =>
  db.hazmatShipment.create({
    data: {
      tenantId: tenant.id, tripId, reference: `HZ-${n}`, productName: "Diésel", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
      driverCode: values.driverCode ?? "C-SAL", vehicleCode: "V-SAL", tankCode: "E-SAL", safetyDataSheetRef: "SDS-1",
      ...(values.approved ? { status: "PROGRAMADA", approvedAt: new Date(), approvedById: userId } : { status: "ELEGIBILIDAD_CALCULADA" }),
    },
  });
type Entity = "CONDUCTOR" | "VEHICULO" | "EQUIPO" | "CLIENTE";
const document = (entityType: Entity, entityId: string, values: { name?: string; blocksDispatch?: boolean; status?: "VIGENTE" | "SUSPENDIDO"; expiresAt?: Date } = {}) =>
  db.complianceDocument.create({
    data: {
      tenantId: tenant.id, entityType, entityId, documentType: "PERMISO", name: values.name ?? `Permiso ${entityId}`,
      status: values.status ?? "VIGENTE", expiresAt: values.expiresAt ?? new Date("2035-01-01T00:00:00Z"), blocksDispatch: values.blocksDispatch ?? false,
    },
  });
const exception = (gate: "COMPLIANCE" | "MAINTENANCE", scope: "TRIP" | "ASSET", targetKey: string) =>
  db.complianceException.create({ data: { tenantId: tenant.id, gate, scope, targetKey, justification: "Autorizado", approverId: userId } });
const YESTERDAY = new Date(Date.now() - 26 * 60 * 60 * 1000);
const advance = (tripId: string, nextStatus: string) =>
  transitionTripAction(tenant.slug, idleActionResult, form({ tripId, nextStatus }));
const command = (tripId: string, nextStatus: "EN_ROUTE_TO_ORIGIN" | "ARRIVED_AT_ORIGIN" | "IN_TRANSIT", sequence = 1): OfflineCommand => ({
  schemaVersion: 1,
  idempotencyKey: randomUUID(),
  clientQueuedAt: new Date().toISOString(),
  localSequence: sequence,
  payload: { actionType: "trip.transition", tripId, nextStatus },
});
const sync = (commands: OfflineCommand[]) =>
  processOfflineBatch({ userId, userName: "Conductor", tenantId: tenant.id, tenantSlug: tenant.slug, driverId, role: "DRIVER" }, commands);
const statusOf = async (id: string) => (await db.trip.findUniqueOrThrow({ where: { id } })).status;
const events = (tripId: string) => db.tripEvent.count({ where: { tenantId: tenant.id, tripId } });

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  const user = await createTestUser(db, "sal-conductor");
  userId = user.id;
  users.push(user.id);
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, userId, code: "C-SAL", name: "Conductor", license: "L" } })).id;
  vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "V-SAL", plate: "SAL-1", type: "CABEZAL" } })).id;
  equipmentId = (await db.equipment.create({ data: { tenantId: tenant.id, code: "E-SAL", type: "CISTERNA" } })).id;
  // Sin ellos una orden no se puede aprobar (`computeHazmatReadiness`).
  await document("CONDUCTOR", "C-SAL");
  await document("CONDUCTOR", "OTRO");
  await document("VEHICULO", "V-SAL");
  await document("EQUIPO", "E-SAL");
  session.current = { user: { id: userId, name: "Conductor" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "DRIVER" } };
});

beforeEach(() => {
  notices.length = 0;
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("salida con señal", () => {
  it("no sale con una orden sin aprobar enlazada después de asignar", async () => {
    const t = await trip();
    const linked = await order(t.id, { approved: false });
    const result = await advance(t.id, "EN_ROUTE_TO_ORIGIN");
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining(`sin aprobar en este viaje: ${linked.reference}`) });
    expect(await statusOf(t.id)).toBe("DRIVER_CONFIRMED");
    expect(await events(t.id)).toBe(0);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "trip.departure_blocked", entityId: t.id } })).toBe(1);
  });

  it("con otros recursos no sale cargada, y sí con una excepción del viaje", async () => {
    const t = await trip("LOADING_OR_PICKUP");
    await order(t.id, { approved: true, driverCode: "OTRO" });
    expect(await advance(t.id, "IN_TRANSIT")).toMatchObject({ status: "error", message: expect.stringContaining("conductor OTRO") });
    await exception("COMPLIANCE", "TRIP", t.id);
    expect(await advance(t.id, "IN_TRANSIT")).toMatchObject({ status: "success" });
  });

  it("con la orden aprobada para estos recursos sale", async () => {
    const t = await trip();
    await order(t.id, { approved: true });
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({ status: "success" });
  });

  it("no sale con un documento de una unidad vencido después de asignar, salvo excepción aprobada", async () => {
    const t = await trip();
    const doc = await document("CONDUCTOR", "c-sal", { name: "Licencia", blocksDispatch: true, expiresAt: YESTERDAY });
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({ status: "error", message: expect.stringContaining("Licencia (c-sal): vencido") });
    expect(await statusOf(t.id)).toBe("DRIVER_CONFIRMED");
    const approved = await exception("COMPLIANCE", "ASSET", "CONDUCTOR:C-SAL");
    expect(await departureProblem(tenant.id, t.id)).toBeNull();
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({ status: "success" });
    await db.complianceException.delete({ where: { id: approved.id } });
    await db.complianceDocument.delete({ where: { id: doc.id } });
  });

  it("mira el cliente que el viaje tiene hoy; solo una excepción del viaje lo levanta", async () => {
    const t = await trip("LOADING_OR_PICKUP");
    const customer = await db.customerAccount.create({ data: { tenantId: tenant.id, code: "CLI-SAL", name: "Cliente con contrato suspendido" } });
    const doc = await document("CLIENTE", "CLI-SAL", { name: "Contrato", blocksDispatch: true, status: "SUSPENDIDO" });
    expect(await departureProblem(tenant.id, t.id)).toBeNull();
    await db.trip.update({ where: { id: t.id }, data: { customerAccountId: customer.id } });
    const assetOnly = await exception("COMPLIANCE", "ASSET", "CONDUCTOR:C-SAL");
    expect(await advance(t.id, "IN_TRANSIT")).toMatchObject({ status: "error", message: expect.stringContaining("Contrato (CLI-SAL): suspendido") });
    await exception("COMPLIANCE", "TRIP", t.id);
    expect(await advance(t.id, "IN_TRANSIT")).toMatchObject({ status: "success" });
    await db.complianceException.delete({ where: { id: assetOnly.id } });
    await db.complianceDocument.delete({ where: { id: doc.id } });
  });

  it("no sale con una orden de taller que bloquea la unidad, salvo excepción de mantenimiento; la tarjeta dice lo mismo", async () => {
    const t = await trip();
    const workshop = await db.maintenanceOrder.create({
      data: { tenantId: tenant.id, assetType: "VEHICULO", assetCode: "v-sal", type: "CORRECTIVO", status: "EN_PROGRESO", description: "Frenos", blocksAsset: true },
    });
    const expected = "Mantenimiento bloqueante abierto para v-sal";
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({ status: "error", message: expect.stringContaining(expected) });
    const card = await db.trip.findUniqueOrThrow({
      where: { id: t.id },
      include: { driver: true, vehicle: true, equipment: true, customerAccount: true, serviceRequest: { select: { cargoDetails: true } } },
    });
    expect((await getTripsBlockers(tenant.id, [card])).get(t.id)).toEqual([{ text: expected, exempt: false }]);
    // Una excepción de cumplimiento no levanta el taller.
    const other = await exception("COMPLIANCE", "TRIP", t.id);
    expect(await departureProblem(tenant.id, t.id)).toContain(expected);
    const approved = await exception("MAINTENANCE", "ASSET", "VEHICULO:V-SAL");
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({ status: "success" });
    await db.complianceException.deleteMany({ where: { id: { in: [other.id, approved.id] } } });
    await db.maintenanceOrder.delete({ where: { id: workshop.id } });
  });

  it("no sale con una orden aprobada que dejó de cumplir porque venció un documento suyo, ni con excepción", async () => {
    const t = await trip();
    const linked = await order(t.id, { approved: true });
    const tank = await db.complianceDocument.findFirstOrThrow({ where: { tenantId: tenant.id, entityType: "EQUIPO", entityId: "E-SAL" } });
    await db.complianceDocument.update({ where: { id: tank.id }, data: { expiresAt: YESTERDAY } });
    await exception("COMPLIANCE", "TRIP", t.id);
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({
      status: "error",
      message: expect.stringContaining(`Orden ${linked.reference} de carga peligrosa ya no cumple: Documentación de la cisterna`),
    });
    await db.complianceDocument.update({ where: { id: tank.id }, data: { expiresAt: new Date("2035-01-01T00:00:00Z") } });
    expect(await advance(t.id, "EN_ROUTE_TO_ORIGIN")).toMatchObject({ status: "success" });
  });

  it("no mira viajes de otra empresa", async () => {
    const t = await trip();
    await order(t.id, { approved: false });
    const other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
    try {
      expect(await departureProblem(other.id, t.id)).toBeNull();
    } finally {
      await destroyTestTenant(db, other.id);
    }
  });
});

describe("salida hecha sin señal", () => {
  it("se rechaza con un motivo claro, sin duplicar al reenviar, y se puede repetir cuando se corrija", async () => {
    const t = await trip();
    const linked = await order(t.id, { approved: false });
    const departure = command(t.id, "EN_ROUTE_TO_ORIGIN", 1);
    const arrival = command(t.id, "ARRIVED_AT_ORIGIN", 2);

    const first = await sync([departure, arrival]);
    expect(first[0]).toMatchObject({ status: "REJECTED", errorCode: "DEPARTURE_BLOCKED", retryable: false, currentServerState: "DRIVER_CONFIRMED" });
    expect(first[1]).toMatchObject({ status: "CONFLICT", errorCode: "STATE_CONFLICT" });
    // Reenvío de lo mismo (se perdió la respuesta): la misma contestación, sin segundo recibo, constancia ni aviso.
    const again = await sync([departure, arrival]);
    expect(again[0]).toMatchObject({ status: "REJECTED", errorCode: "DEPARTURE_BLOCKED" });
    expect(await statusOf(t.id)).toBe("DRIVER_CONFIRMED");
    expect(await events(t.id)).toBe(0);
    expect(await db.offlineCommandReceipt.count({ where: { tenantId: tenant.id, tripId: t.id } })).toBe(2);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "trip.departure_blocked", entityId: t.id } })).toBe(1);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ recipient: "operations", subject: `Salida frenada ${t.reference}` });

    await db.hazmatShipment.update({ where: { id: linked.id }, data: { approvedAt: new Date(), approvedById: userId } });
    const retry = await sync([command(t.id, "EN_ROUTE_TO_ORIGIN", 3)]);
    expect(retry[0]).toMatchObject({ status: "ACCEPTED" });
    expect(await statusOf(t.id)).toBe("EN_ROUTE_TO_ORIGIN");
    expect(await events(t.id)).toBe(1);
  });

  it("un documento suspendido mientras no había señal también frena, y el aviso lo nombra", async () => {
    const t = await trip();
    const doc = await document("VEHICULO", "SAL-1", { name: "Póliza", blocksDispatch: true, status: "SUSPENDIDO" });
    const [result] = await sync([command(t.id, "EN_ROUTE_TO_ORIGIN")]);
    expect(result).toMatchObject({ status: "REJECTED", errorCode: "DEPARTURE_BLOCKED" });
    expect(await statusOf(t.id)).toBe("DRIVER_CONFIRMED");
    expect(notices[0]?.body).toContain("Póliza (SAL-1): suspendido");
    await db.complianceDocument.delete({ where: { id: doc.id } });
  });
});
