import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * CR-06 en formularios (ADR-069): un id mal formado, inexistente o de OTRA empresa da el mismo mensaje en el
 * propio formulario, sin error genérico y sin tocar nada ajeno.
 */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({
  requireTenantMembership: async () => session.current,
  requireTenantRole: async () => session.current,
  requireTenantPermission: async () => session.current,
  requireCustomerMembership: async () => session.current,
  requirePlatformRole: async () => (session.current as { user: unknown }).user,
  requireAuthenticatedUser: async () => (session.current as { user: unknown }).user,
  getCurrentSession: async () => null,
  revokeSessionById: async () => false,
  requiresMfaForRole: () => false,
}));
vi.mock("@/lib/server/modules", () => ({ requireModuleEnabled: async () => {}, getEnabledModules: async () => [] }));
// La identidad reciente (SEG-08) se prueba en recent-identity.db.test.ts; aquí se da por confirmada.
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/providers/notifications", () => ({ sendLocalNotification: vi.fn() }));

import { idleActionResult, type ActionResult } from "@/lib/server/action-result";
import * as trips from "@/lib/server/actions";
import { changeRecommendationStatusAction } from "@/lib/server/ai-actions";
import { markTripBilledAction, setRateCardActiveAction } from "@/lib/server/billing-actions";
import { setLocationActiveAction, setServiceTypeActiveAction, updateLocationAction, updateServiceTypeAction } from "@/lib/server/catalog-actions";
import { addContainerChargeAction, setContainerReleaseAction, transitionContainerAction } from "@/lib/server/container-actions";
import { setCustomerActiveAction, updateCustomerAction } from "@/lib/server/customer-actions";
import { resendCustomerAccessAction, setCustomerAccessActiveAction } from "@/lib/server/customer-user-actions";
import { generateDriverRecommendationAction } from "@/lib/server/driver-recommendation-actions";
import { addAvailabilityExceptionAction, deleteAvailabilityExceptionAction, saveDriverScheduleAction } from "@/lib/server/driver-schedule-actions";
import { revokeComplianceExceptionAction } from "@/lib/server/exception-actions";
import { addFeedbackCommentAction, changeFeedbackStatusAction, respondToFeedbackAction } from "@/lib/server/feedback-actions";
import { setAssetActiveAction, updateEquipmentAction, updateVehicleAction } from "@/lib/server/fleet-actions";
import { refreshHazmatComplianceAction } from "@/lib/server/hazmat-actions";
import { transitionMaintenanceOrderAction } from "@/lib/server/maintenance-actions";
import { confirmRequestAsTripAction, customerRequestAction, reviewRequestAction } from "@/lib/server/request-actions";
import { calculateRouteEstimateAction } from "@/lib/server/route-actions";
import { revokeSessionAction } from "@/lib/server/session-actions";
import { endSupportSessionAction, startSupportSessionAction } from "@/lib/server/support-actions";
import { changeTenantPlanAction, changeTenantStatusAction, updateTenantAction } from "@/lib/server/tenant-actions";
import { toggleMembershipAction, updateDriverAction, updateTenantUserAction } from "@/lib/server/tenant-user-actions";
import { setTripEtaAction } from "@/lib/server/trip-eta-actions";

const db = connectTestDb();
let mine: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
const users: string[] = [];
/** Registros reales de OTRA empresa, para comprobar que su id no se distingue de uno inventado. */
const foreign = {} as Record<
  "trip" | "request" | "driver" | "vehicle" | "equipment" | "location" | "serviceType" | "customer" | "membership" | "customerMembership" | "container" | "rateCard" | "availability",
  string
>;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

/** Los tres casos que no deben distinguirse. */
const cases = (foreignId: string) => ["no-es-un-id", "11111111-1111-4111-8111-111111111111", foreignId];

async function sameError(run: (id: string) => Promise<ActionResult>, foreignId: string, message: RegExp) {
  for (const id of cases(foreignId)) {
    const result = await run(id);
    expect(result, `id ${id}`).toMatchObject({ status: "error", message: expect.stringMatching(message) });
  }
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  mine = await createTestTenant(db);
  other = await createTestTenant(db);
  await createBasics(db, mine.id);
  basics = await createBasics(db, other.id);
  const [admin, person] = [await createTestUser(db, "ids-admin"), await createTestUser(db, "ids-otro")];
  users.push(admin.id, person.id);

  const tenantId = other.id;
  foreign.customer = basics.customerId;
  foreign.serviceType = basics.serviceTypeId;
  foreign.trip = (await db.trip.create({ data: { tenantId, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "ZZ-AJENO", origin: "A", destination: "B", scheduledAt: new Date() } })).id;
  foreign.request = (await db.serviceRequest.create({ data: { tenantId, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "ZZ-SOL", origin: "A", destination: "B", requestedDate: new Date(), cargoDetails: "Carga" } })).id;
  foreign.driver = (await db.driver.create({ data: { tenantId, code: "ZZ-C1", name: "Conductor ajeno", license: "L" } })).id;
  foreign.vehicle = (await db.vehicle.create({ data: { tenantId, code: "ZZ-V1", plate: "ZZ-P1", type: "Camión" } })).id;
  foreign.equipment = (await db.equipment.create({ data: { tenantId, code: "ZZ-E1", type: "Chasis" } })).id;
  foreign.location = (await db.location.create({ data: { tenantId, name: "Patio ajeno", address: "Calle 1" } })).id;
  foreign.membership = (await db.tenantMembership.create({ data: { tenantId, userId: person.id, role: "DISPATCHER" } })).id;
  foreign.customerMembership = (await db.customerMembership.create({ data: { tenantId, userId: person.id, customerAccountId: basics.customerId, role: "CUSTOMER_ADMIN" } })).id;
  foreign.container = (await db.container.create({ data: { tenantId, reference: "ZZ-CONT", operationType: "IMPORTACION" } })).id;
  foreign.rateCard = (await db.rateCard.create({ data: { tenantId, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, amountMinor: 100, currency: "USD" } })).id;
  foreign.availability = (await db.driverAvailabilityException.create({ data: { tenantId, driverId: foreign.driver, date: new Date("2027-01-05"), type: "VACATION" } })).id;

  session.current = {
    user: { id: admin.id, name: "Propietario", platformRole: "PLATFORM_SUPER_ADMIN" },
    tenant: { id: mine.id, slug: mine.slug, name: "Mía" },
    membership: { role: "TENANT_OWNER" },
    customerAccount: { id: basics.customerId, name: "Cliente" },
  };
});

afterAll(async () => {
  await destroyTestTenant(db, mine.id);
  await destroyTestTenant(db, other.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("formularios con un id manipulado (ADR-069)", () => {
  const slug = () => mine.slug;
  const prev = idleActionResult;

  it("tarjetas de viaje: asignar, avanzar, ETA, evidencia, incidencia, ruta y recomendación", async () => {
    const message = /El viaje no existe o no pertenece/;
    await sameError((id) => trips.assignTripAction(slug(), prev, form({ tripId: id, vehicleId: foreign.vehicle, driverId: foreign.driver })), foreign.trip, message);
    await sameError((id) => trips.transitionTripAction(slug(), prev, form({ tripId: id, nextStatus: "CANCELLED", reason: "motivo" })), foreign.trip, message);
    await sameError((id) => setTripEtaAction(slug(), prev, form({ tripId: id, eta: "2027-01-05T10:00" })), foreign.trip, message);
    await sameError((id) => trips.submitProofAction(slug(), prev, form({ tripId: id, receiverName: "Persona" })), foreign.trip, message);
    await sameError((id) => trips.approveProofAction(slug(), prev, form({ tripId: id })), foreign.trip, message);
    await sameError((id) => trips.rejectProofAction(slug(), prev, form({ tripId: id, reason: "borrosa" })), foreign.trip, message);
    await sameError((id) => trips.reportIncidentAction(slug(), prev, form({ tripId: id })), foreign.trip, message);
    await sameError((id) => calculateRouteEstimateAction(prev, form({ tenantSlug: slug(), tripId: id })), foreign.trip, message);
    await sameError((id) => generateDriverRecommendationAction(prev, form({ tenantSlug: slug(), tripId: id })), foreign.trip, message);
    await sameError((id) => markTripBilledAction(slug(), id, prev, form({})), foreign.trip, /El viaje no existe en su empresa/);
    expect((await db.trip.findUniqueOrThrow({ where: { id: foreign.trip } })).status).toBe("REQUESTED");
    expect(await db.incident.count({ where: { tripId: foreign.trip } })).toBe(0);
  });

  it("solicitudes (empresa y cliente)", async () => {
    await sameError((id) => confirmRequestAsTripAction(slug(), prev, form({ requestId: id })), foreign.request, /La solicitud no existe/);
    await sameError((id) => reviewRequestAction(slug(), prev, form({ requestId: id, decision: "reject", reason: "fuera de zona" })), foreign.request, /La solicitud no existe/);
    await sameError((id) => customerRequestAction(slug(), prev, form({ requestId: id, decision: "cancel", reason: "ya no" })), foreign.request, /La solicitud no existe/);
    expect((await db.serviceRequest.findUniqueOrThrow({ where: { id: foreign.request } })).status).toBe("REQUESTED");
  });

  it("fichas: conductor, agenda, flota, lugares, servicios, clientes y usuarios", async () => {
    await sameError((id) => updateDriverAction(slug(), id, prev, form({ name: "Otro", license: "X1", status: "INACTIVE" })), foreign.driver, /El conductor no existe/);
    await sameError((id) => saveDriverScheduleAction(slug(), prev, form({ tenantSlug: slug(), driverId: id })), foreign.driver, /El conductor no existe/);
    await sameError((id) => addAvailabilityExceptionAction(slug(), prev, form({ tenantSlug: slug(), driverId: id, date: "2027-01-05", type: "VACATION" })), foreign.driver, /El conductor no existe/);
    await sameError((id) => deleteAvailabilityExceptionAction(prev, form({ tenantSlug: slug(), exceptionId: id })), foreign.availability, /La excepción no existe/);
    await sameError((id) => updateVehicleAction(slug(), id, prev, form({ plate: "NUEVA-1", type: "Camión" })), foreign.vehicle, /El vehículo no existe/);
    await sameError((id) => updateEquipmentAction(slug(), id, prev, form({ type: "Chasis" })), foreign.equipment, /El equipo no existe/);
    await sameError((id) => updateLocationAction(slug(), id, prev, form({ name: "Nuevo nombre", address: "Calle 2" })), foreign.location, /El lugar no existe/);
    await sameError((id) => updateServiceTypeAction(slug(), id, prev, form({ name: "Nuevo nombre" })), foreign.serviceType, /El tipo de servicio no existe/);
    await sameError((id) => updateCustomerAction(slug(), id, prev, form({ name: "Nuevo nombre" })), foreign.customer, /El cliente no existe/);
    await sameError((id) => updateTenantUserAction(slug(), id, prev, form({ name: "Nombre", role: "DISPATCHER", active: "on" })), foreign.membership, /El usuario no existe/);
    await sameError((id) => toggleMembershipAction(prev, form({ tenantSlug: slug(), membershipId: id })), foreign.membership, /El usuario no existe/);

    expect((await db.driver.findUniqueOrThrow({ where: { id: foreign.driver } })).name).toBe("Conductor ajeno");
    expect((await db.vehicle.findUniqueOrThrow({ where: { id: foreign.vehicle } })).plate).toBe("ZZ-P1");
    expect((await db.location.findUniqueOrThrow({ where: { id: foreign.location } })).name).toBe("Patio ajeno");
    expect((await db.tenantMembership.findUniqueOrThrow({ where: { id: foreign.membership } })).active).toBe(true);
    expect(await db.driverAvailabilityException.count({ where: { id: foreign.availability } })).toBe(1);
  });

  it("contenedores, tarifas, mantenimiento, materiales peligrosos, cumplimiento, sugerencias y comentarios", async () => {
    await sameError((id) => transitionContainerAction(slug(), prev, form({ containerId: id, nextStatus: "DESCARGADO" })), foreign.container, /El contenedor no existe/);
    await sameError((id) => setContainerReleaseAction(slug(), prev, form({ containerId: id, releaseStatus: "LIBERADO" })), foreign.container, /El contenedor no existe/);
    await sameError((id) => addContainerChargeAction(slug(), prev, form({ containerId: id, type: "DEMURRAGE", ratePerDay: "10", currency: "USD", startAt: "2027-01-05" })), foreign.container, /El contenedor no existe/);
    await sameError((id) => setRateCardActiveAction(slug(), id, false), foreign.rateCard, /La tarifa no existe/);
    await sameError((id) => transitionMaintenanceOrderAction(slug(), prev, form({ orderId: id, action: "start" })), foreign.trip, /La orden no existe/);
    await sameError((id) => refreshHazmatComplianceAction(slug(), prev, form({ shipmentId: id })), foreign.trip, /El embarque no existe/);
    await sameError((id) => revokeComplianceExceptionAction(slug(), prev, form({ exceptionId: id })), foreign.trip, /La excepción no existe/);
    await sameError((id) => changeRecommendationStatusAction(prev, form({ tenantSlug: slug(), recommendationId: id, status: "ACTED" })), foreign.trip, /La recomendación no existe/);
    await sameError((id) => changeFeedbackStatusAction(prev, form({ context: "tenant", tenantSlug: slug(), feedbackId: id, status: "CLOSED" })), foreign.trip, /El comentario no existe/);
    await sameError((id) => addFeedbackCommentAction(prev, form({ context: "tenant", tenantSlug: slug(), feedbackId: id, body: "hola" })), foreign.trip, /El comentario no existe/);
    expect((await db.rateCard.findUniqueOrThrow({ where: { id: foreign.rateCard } })).active).toBe(true);
    expect((await db.container.findUniqueOrThrow({ where: { id: foreign.container } })).releaseStatus).toBe("PENDIENTE");
  });

  it("plataforma y cuenta", async () => {
    for (const id of ["no-es-un-id", "11111111-1111-4111-8111-111111111111"]) {
      expect(await changeTenantStatusAction(prev, form({ tenantId: id, action: "suspend" }))).toMatchObject({ status: "error", message: "La empresa no existe." });
      expect(await changeTenantPlanAction(prev, form({ tenantId: id, planCode: "STARTER" }))).toMatchObject({ status: "error", message: "La empresa no existe." });
      expect(await updateTenantAction(id, prev, form({ name: "Nombre", legalName: "Razón" }))).toMatchObject({ status: "error", message: "La empresa no existe." });
      expect(await startSupportSessionAction(prev, form({ tenantId: id, reason: "asistencia" }))).toMatchObject({ status: "error", message: "La empresa no existe." });
      expect(await endSupportSessionAction(prev, form({ sessionId: id }))).toMatchObject({ status: "error", message: "La sesión de soporte no existe." });
      expect(await respondToFeedbackAction(prev, form({ feedbackId: id, response: "hola" }))).toMatchObject({ status: "error" });
      expect(await revokeSessionAction(prev, form({ sessionId: id }))).toMatchObject({ status: "error" });
    }
    expect(await changeTenantPlanAction(prev, form({ tenantId: mine.id, planCode: "INVENTADO" }))).toMatchObject({ status: "error", message: "El plan no existe." });
  });

  it("las acciones de fila que avisan en la página siguiente avisan también con un id mal formado", async () => {
    const rows: [run: (id: string) => Promise<unknown>, foreignId: string, notice: string][] = [
      [(id) => setCustomerActiveAction(slug(), id, false), foreign.customer, "cliente-no-existe"],
      [(id) => setCustomerAccessActiveAction(slug(), id, false), foreign.customerMembership, "acceso-no-valido"],
      [(id) => resendCustomerAccessAction(slug(), id), foreign.customerMembership, "acceso-no-valido"],
      [(id) => setAssetActiveAction(slug(), "vehicle", id, false), foreign.vehicle, "activo-no-existe"],
      [(id) => setLocationActiveAction(slug(), id, false), foreign.location, "registro-no-existe"],
      [(id) => setServiceTypeActiveAction(slug(), id, false), foreign.serviceType, "registro-no-existe"],
    ];
    for (const [run, foreignId, notice] of rows) {
      for (const id of cases(foreignId)) await expect(run(id), `${notice} ${id}`).rejects.toThrow(`aviso=${notice}`);
    }
    expect((await db.customerAccount.findUniqueOrThrow({ where: { id: foreign.customer } })).active).toBe(true);
    expect((await db.customerMembership.findUniqueOrThrow({ where: { id: foreign.customerMembership } })).active).toBe(true);
  });
});
