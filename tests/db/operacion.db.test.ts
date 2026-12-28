import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, type TenantBasics, type TestTenant } from "./helpers/tenants";

/** Contactos, incidencias, cantidades de carga peligrosa, solicitudes cerradas y límites de contenedor, con base real. */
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

import { idleActionResult, type ActionResult } from "@/lib/server/action-result";
import { getComplianceTotals } from "@/lib/server/compliance-data";
import { getContainerDeadlines } from "@/lib/server/container-data";
import { createCustomerContactAction, deleteCustomerContactAction, updateCustomerContactAction } from "@/lib/server/customer-contact-actions";
import { recordHazmatQuantitiesAction } from "@/lib/server/hazmat-actions";
import { followUpIncidentAction, updateIncidentDetailsAction } from "@/lib/server/incident-actions";
import { getTenantClosedRequestsPage, getTenantOverdueIncidents } from "@/lib/server/tenant-dashboard-data";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;
let basicsA: TenantBasics;
let basicsB: TenantBasics;

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const viewer = () => ({ tenantId: a.id, role: "TENANT_OWNER" as const });

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const status = async (result: Promise<ActionResult>) => (await result).status;

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  actAs(owner);
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("contactos del cliente (BD real)", () => {
  it("se crean, corrigen y quitan; los de otra empresa no se tocan", async () => {
    const fields = { name: "Ana", email: "ana@example.test", phone: "6000-0000" };
    expect(await status(createCustomerContactAction(a.slug, basicsA.customerId, idleActionResult, form(fields)))).toBe("success");
    expect(await status(createCustomerContactAction(a.slug, basicsB.customerId, idleActionResult, form(fields)))).toBe("error");
    const contact = await db.customerContact.findFirstOrThrow({ where: { tenantId: a.id } });
    expect(await status(updateCustomerContactAction(a.slug, contact.id, idleActionResult, form({ ...fields, name: "Ana B" })))).toBe("success");

    const foreign = await db.customerContact.create({ data: { tenantId: b.id, customerAccountId: basicsB.customerId, name: "Otro", email: "o@example.test" } });
    expect(await status(updateCustomerContactAction(a.slug, foreign.id, idleActionResult, form(fields)))).toBe("error");
    expect(await status(deleteCustomerContactAction(a.slug, foreign.id, idleActionResult, form({})))).toBe("error");
    expect(await db.customerContact.findUnique({ where: { id: foreign.id } })).toMatchObject({ name: "Otro" });

    expect(await status(deleteCustomerContactAction(a.slug, contact.id, idleActionResult, form({})))).toBe("success");
    expect(await db.customerContact.count({ where: { tenantId: a.id } })).toBe(0);
  });
});

describe("plazo de las incidencias (BD real)", () => {
  const incident = (tenantId: string, category: string, extra: object) =>
    db.incident.create({ data: { tenantId, category, internalDescription: "ZZ", ...extra } });

  it("vencidas: por fecha propia o por prioridad, solo las abiertas de la empresa", async () => {
    await incident(a.id, "critica-vencida", { priority: "CRITICAL", createdAt: ago(5) });
    await incident(a.id, "media-en-plazo", { priority: "MEDIUM", createdAt: ago(5) });
    await incident(a.id, "fecha-propia", { priority: "LOW", createdAt: ago(5), dueAt: ago(1) });
    await incident(a.id, "aplazada", { priority: "CRITICAL", createdAt: ago(5), dueAt: ago(-24) });
    await incident(a.id, "resuelta", { priority: "CRITICAL", createdAt: ago(500), status: "RESOLVED" });
    await incident(b.id, "ajena", { priority: "CRITICAL", createdAt: ago(500) });

    const overdue = await getTenantOverdueIncidents(viewer());
    expect(overdue.map((row) => row.category)).toEqual(["critica-vencida", "fecha-propia"]);
  });

  it("guarda causa y medidas, y al resolver anota la fecha", async () => {
    const row = await incident(a.id, "seguimiento", { createdAt: ago(5) });
    expect(await status(updateIncidentDetailsAction(a.slug, idleActionResult, form({ incidentId: row.id, rootCause: "Llanta", correctiveAction: "Revisar" })))).toBe("success");
    expect(await status(followUpIncidentAction(a.slug, idleActionResult, form({ incidentId: row.id, status: "RESOLVED", note: "Se cambió la llanta" })))).toBe("success");
    const saved = await db.incident.findUniqueOrThrow({ where: { id: row.id } });
    expect(saved).toMatchObject({ rootCause: "Llanta", correctiveAction: "Revisar", status: "RESOLVED" });
    expect(saved.resolvedAt).toBeInstanceOf(Date);
    expect(await db.auditLog.count({ where: { tenantId: a.id, action: "incident.details.update", entityId: row.id } })).toBe(1);

    const foreign = await incident(b.id, "ajena-detalle", {});
    expect(await status(updateIncidentDetailsAction(a.slug, idleActionResult, form({ incidentId: foreign.id, rootCause: "x" })))).toBe("error");
    expect((await db.incident.findUniqueOrThrow({ where: { id: foreign.id } })).rootCause).toBeNull();
  });
});

describe("cantidades de carga peligrosa (BD real)", () => {
  it("guarda decimales y lote sin retirar la aprobación; la de otra empresa no existe", async () => {
    const shipment = (tenantId: string) =>
      db.hazmatShipment.create({ data: { tenantId, reference: "ZZ-HZ-Q", productName: "Diésel", status: "LLEGADA_DESTINO", approvedAt: new Date() } });
    const own = await shipment(a.id);
    const foreign = await shipment(b.id);
    const fields = { dispatchedQty: "1000.125", receivedQty: "998.5", lot: "L-7" };

    expect(await status(recordHazmatQuantitiesAction(a.slug, idleActionResult, form({ shipmentId: own.id, ...fields })))).toBe("success");
    const saved = await db.hazmatShipment.findUniqueOrThrow({ where: { id: own.id } });
    expect([saved.dispatchedQty?.toString(), saved.receivedQty?.toString(), saved.lot, saved.status]).toEqual(["1000.125", "998.5", "L-7", "LLEGADA_DESTINO"]);
    expect(saved.approvedAt).not.toBeNull();

    expect(await status(recordHazmatQuantitiesAction(a.slug, idleActionResult, form({ shipmentId: foreign.id, ...fields })))).toBe("error");
    expect((await db.hazmatShipment.findUniqueOrThrow({ where: { id: foreign.id } })).lot).toBeNull();
  });
});

describe("listas nuevas (BD real)", () => {
  it("solicitudes cerradas: solo rechazadas y canceladas de la empresa", async () => {
    const request = (tenantId: string, basics: TenantBasics, reference: string, state: "REQUESTED" | "REJECTED" | "CANCELLED") =>
      db.serviceRequest.create({
        data: {
          tenantId, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference, status: state,
          origin: "A", destination: "B", requestedDate: new Date(),
        },
      });
    await request(a.id, basicsA, "ZZ-ABIERTA", "REQUESTED");
    await request(a.id, basicsA, "ZZ-RECHAZADA", "REJECTED");
    await request(a.id, basicsA, "ZZ-CANCELADA", "CANCELLED");
    await request(b.id, basicsB, "ZZ-AJENA", "REJECTED");

    const { requests, total } = await getTenantClosedRequestsPage(viewer(), 1);
    expect(total).toBe(2);
    expect(requests.map((row) => row.reference).sort()).toEqual(["ZZ-CANCELADA", "ZZ-RECHAZADA"]);
  });

  it("límites de contenedor: solo los abiertos y cercanos de la empresa", async () => {
    const container = (tenantId: string, reference: string, extra: object) =>
      db.container.create({ data: { tenantId, reference, operationType: "IMPORTACION", ...extra } });
    await container(a.id, "ZZ-CERCA", { returnDeadline: new Date(Date.now() + 24 * HOUR) });
    await container(a.id, "ZZ-LEJOS", { returnDeadline: new Date(Date.now() + 30 * 24 * HOUR) });
    await container(a.id, "ZZ-CANCELADO", { returnDeadline: ago(48), status: "CANCELADO" });
    await container(b.id, "ZZ-AJENO", { returnDeadline: ago(48) });

    expect((await getContainerDeadlines(a.id, 3)).map((row) => row.reference)).toEqual(["ZZ-CERCA"]);
  });

  it("los días de aviso del documento deciden cuándo está por vencer", async () => {
    const before = (await getComplianceTotals(a.id)).counts.PROXIMO_A_VENCER;
    const doc = (name: string, alertDaysBefore: number[]) =>
      db.complianceDocument.create({
        data: {
          tenantId: a.id, entityType: "TERMINAL", entityId: "MIT", documentType: "Permiso", name, status: "VIGENTE",
          expiresAt: new Date(Date.now() + 40 * 24 * HOUR), alertDaysBefore,
        },
      });
    await doc("ZZ aviso 30", [30]);
    await doc("ZZ aviso 45", [45]);

    expect((await getComplianceTotals(a.id)).counts.PROXIMO_A_VENCER).toBe(before + 1);
  });
});
