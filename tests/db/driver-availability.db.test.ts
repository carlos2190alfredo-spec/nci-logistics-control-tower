import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TestTenant } from "./helpers/tenants";

/** ADR-087: las ausencias se cargan por rango y asignar o reprogramar avisan, sin bloquear. */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));
vi.mock("@/lib/server/party-mail", () => ({ mailDriverAboutTrip: vi.fn(), mailCustomerAboutTrip: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { assignTripAction } from "@/lib/server/actions";
import { addAvailabilityExceptionAction } from "@/lib/server/driver-schedule-actions";
import { rescheduleTripAction } from "@/lib/server/reschedule-actions";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
const users: string[] = [];
let driverId: string;
let vehicleId: string;
let equipmentId: string;
let tripId: string;
let foreignDriverId: string;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const addAbsence = (values: Record<string, string>) =>
  addAvailabilityExceptionAction(tenant.slug, idleActionResult, form({ driverId, type: "VACATION", ...values }));

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  const basics = await createBasics(db, tenant.id);
  const user = await createTestUser(db, "avail-ops");
  users.push(user.id);
  driverId = (await db.driver.create({ data: { tenantId: tenant.id, code: "C-AUS", name: "Ausente", license: "L" } })).id;
  foreignDriverId = (await db.driver.create({ data: { tenantId: other.id, code: "C-AJ", name: "Ajeno", license: "L" } })).id;
  vehicleId = (await db.vehicle.create({ data: { tenantId: tenant.id, code: "V-AUS", plate: "AUS-1", type: "CAMION" } })).id;
  equipmentId = (await db.equipment.create({ data: { tenantId: tenant.id, code: "E-AUS", type: "CHASIS" } })).id;
  tripId = (
    await db.trip.create({
      data: {
        tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "AUS-1",
        origin: "A", destination: "B", scheduledAt: new Date("2027-03-10T15:00:00Z"), status: "CONFIRMED",
      },
    })
  ).id;
  session.current = { user: { id: user.id, name: "Operaciones" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "OPERATIONS_MANAGER" } };
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("ausencias por rango", () => {
  it("crea un día por fecha, no repite los ya cargados y los audita", async () => {
    expect(await addAbsence({ date: "2027-03-09", dateTo: "2027-03-12" })).toMatchObject({ status: "success", message: "Excepción agregada: 4 días." });
    expect(await addAbsence({ date: "2027-03-12", dateTo: "2027-03-13" })).toMatchObject({ status: "success", message: "Excepción agregada." });
    const rows = await db.driverAvailabilityException.findMany({ where: { tenantId: tenant.id, driverId }, orderBy: { date: "asc" } });
    expect(rows.map((row) => row.date.toISOString().slice(0, 10))).toEqual(["2027-03-09", "2027-03-10", "2027-03-11", "2027-03-12", "2027-03-13"]);
    expect(await db.auditLog.count({ where: { tenantId: tenant.id, action: "driver.availability_exception.created" } })).toBe(2);
  });

  it.each([
    [{ date: "2027-04-10", dateTo: "2027-04-01" }, "La fecha final no puede ser anterior a la inicial."],
    [{ date: "2027-01-01", dateTo: "2027-12-31" }, "Registre como máximo 92 días de una vez."],
    [{ date: "2027-02-31" }, "Escriba una fecha válida."],
  ])("%o se rechaza", async (values, message) => {
    expect(await addAbsence(values)).toMatchObject({ status: "error", message });
  });

  it("no toca conductores de otra empresa", async () => {
    expect(await addAbsence({ driverId: foreignDriverId, date: "2027-05-01" })).toMatchObject({ status: "error" });
    expect(await db.driverAvailabilityException.count({ where: { driverId: foreignDriverId } })).toBe(0);
  });
});

describe("avisos, sin bloquear", () => {
  it("asignar en vacaciones se guarda y avisa", async () => {
    const result = await assignTripAction(tenant.slug, idleActionResult, form({ tripId, vehicleId, equipmentId, driverId }));
    expect(result).toMatchObject({ status: "success", message: expect.stringContaining("Aviso: el conductor tiene «Vacaciones»") });
    expect((await db.trip.findUniqueOrThrow({ where: { id: tripId } })).driverId).toBe(driverId);
  });

  it("reprogramar a un día libre de ausencias no avisa; volver a las vacaciones sí", async () => {
    const reschedule = (scheduledAt: string) =>
      rescheduleTripAction(tenant.slug, idleActionResult, form({ tripId, scheduledAt, reason: "Cambio pedido por el cliente" }));
    expect(await reschedule("2027-03-20T10:00")).toMatchObject({ status: "success", message: expect.not.stringContaining("Aviso") });
    expect(await reschedule("2027-03-11T10:00")).toMatchObject({ status: "success", message: expect.stringContaining("«Vacaciones»") });
  });

  it("fuera del horario avisa, y un turno extra lo quita", async () => {
    // 2027-03-22 es lunes.
    await db.driverWorkSchedule.create({ data: { tenantId: tenant.id, driverId, dayOfWeek: "MONDAY", startTimeLocal: "08:00", endTimeLocal: "17:00" } });
    const reschedule = (scheduledAt: string) =>
      rescheduleTripAction(tenant.slug, idleActionResult, form({ tripId, scheduledAt, reason: "Cambio pedido por el cliente" }));
    expect(await reschedule("2027-03-22T20:00")).toMatchObject({ message: expect.stringContaining("fuera del horario") });
    await addAbsence({ date: "2027-03-22", type: "EXTRA_SHIFT" });
    expect(await reschedule("2027-03-22T21:00")).toMatchObject({ status: "success", message: expect.not.stringContaining("Aviso") });
  });
});
