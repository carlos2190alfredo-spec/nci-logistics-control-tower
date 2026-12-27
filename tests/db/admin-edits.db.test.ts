import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import {
  createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, type TenantBasics, type TestTenant,
} from "./helpers/tenants";

/** Ediciones de administración y módulos: cada id que llega del navegador se comprueba contra la empresa. */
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
import { updateComplianceDocumentAction } from "@/lib/server/compliance-actions";
import { closeContainerChargeAction, updateContainerAction, voidContainerChargeAction } from "@/lib/server/container-actions";
import { checkDispatchGates } from "@/lib/server/dispatch-gates";
import { updateHazmatShipmentAction } from "@/lib/server/hazmat-actions";
import { updateMaintenanceOrderAction } from "@/lib/server/maintenance-actions";
import { updateBrandingAction } from "@/lib/server/settings-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let basicsA: TenantBasics;
let basicsB: TenantBasics;
let owner: Member;

type Action = (slug: string, previous: ActionResult, data: FormData) => Promise<ActionResult>;
async function run(action: Action, fields: Record<string, string>) {
  actAs(owner);
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return action(a.slug, idleActionResult, data);
}

const trip = (tenantId: string, basics: TenantBasics, reference: string) =>
  db.trip.create({
    data: {
      tenantId, reference, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId,
      status: "REQUESTED", origin: "Colón", destination: "Balboa", scheduledAt: new Date("2027-01-10T12:00:00Z"),
    },
  });

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  basicsA = await createBasics(db, a.id);
  basicsB = await createBasics(db, b.id);
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  await trip(a.id, basicsA, "ZZ-ADM-A");
  await trip(b.id, basicsB, "ZZ-ADM-B");
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("marca de la empresa (BD real)", () => {
  const brand = { wordmark: "ZZ Marca", primary: "#101010", footerText: "ZZ pie" };

  it("crea la fila si no existía, la actualiza después y no toca la de otra empresa", async () => {
    expect(await db.tenantBranding.findUnique({ where: { tenantId: a.id } })).toBeNull();
    expect((await run(updateBrandingAction, brand)).status).toBe("success");
    expect((await run(updateBrandingAction, { ...brand, wordmark: "ZZ Marca 2" })).status).toBe("success");
    expect((await db.tenantBranding.findUnique({ where: { tenantId: a.id } }))?.wordmark).toBe("ZZ Marca 2");
    expect(await db.tenantBranding.findUnique({ where: { tenantId: b.id } })).toBeNull();
    expect(await db.auditLog.count({ where: { tenantId: a.id, action: "tenant.branding.update" } })).toBe(2);
  });
});

describe("contenedores (BD real)", () => {
  it("enlaza cliente y viaje propios; rechaza los de otra empresa y el contenedor ajeno", async () => {
    const own = await db.container.create({ data: { tenantId: a.id, reference: "ZZ-ADM-CT", operationType: "IMPORTACION" } });
    const foreign = await db.container.create({ data: { tenantId: b.id, reference: "ZZ-ADM-CT-B", operationType: "IMPORTACION" } });
    const fields = { containerId: own.id, reference: "ZZ-ADM-CT", operationType: "IMPORTACION", size: "S40", type: "SECO" };

    expect((await run(updateContainerAction, { ...fields, customerAccountId: basicsB.customerId })).status).toBe("error");
    expect((await run(updateContainerAction, { ...fields, tripReference: "ZZ-ADM-B" })).status).toBe("error");
    expect((await run(updateContainerAction, { ...fields, containerId: foreign.id })).status).toBe("error");
    expect((await run(updateContainerAction, { ...fields, tripReference: "zz-adm-a", billOfLading: "BL-1" })).status).toBe("success");

    const saved = await db.container.findUniqueOrThrow({ where: { id: own.id } });
    expect(saved).toMatchObject({ customerAccountId: basicsA.customerId, billOfLading: "BL-1" });
    expect(saved.tripId).not.toBeNull();
    expect((await db.container.findUniqueOrThrow({ where: { id: foreign.id } })).billOfLading).toBeNull();
  });

  it("anula un cargo abierto una sola vez y no toca uno ya pasado al viaje", async () => {
    const container = await db.container.create({ data: { tenantId: a.id, reference: "ZZ-ADM-CT2", operationType: "IMPORTACION" } });
    const make = (status: "PROYECTADO" | "CONCILIADO") =>
      db.containerCharge.create({ data: { tenantId: a.id, containerId: container.id, type: "DEMURRAGE", status, actualAmount: "150" } });
    const open = await make("PROYECTADO");
    const transferred = await make("CONCILIADO");

    expect((await run(voidContainerChargeAction, { chargeId: open.id, reason: "Cargado por error" })).status).toBe("success");
    expect((await run(voidContainerChargeAction, { chargeId: open.id, reason: "Otra vez" })).status).toBe("error");
    expect((await run(voidContainerChargeAction, { chargeId: transferred.id, reason: "No debe" })).status).toBe("error");
    expect((await run(closeContainerChargeAction, { chargeId: open.id, actualAmount: "150" })).status).toBe("error");

    const voided = await db.containerCharge.findUniqueOrThrow({ where: { id: open.id } });
    expect(voided).toMatchObject({ status: "ANULADO", billable: false });
    expect(Number(voided.actualAmount)).toBe(0);
    expect(Number((await db.containerCharge.findUniqueOrThrow({ where: { id: transferred.id } })).actualAmount)).toBe(150);
  });
});

describe("carga peligrosa (BD real)", () => {
  it("enlaza solo con viajes propios y, sin aprobar, frena la asignación", async () => {
    const shipment = await db.hazmatShipment.create({ data: { tenantId: a.id, reference: "ZZ-HZ-1", productName: "Diésel" } });
    const fields = { shipmentId: shipment.id, productName: "Diésel", hazardClass: "NO_APLICA", quantity: "10.5", unit: "gal" };
    expect((await run(updateHazmatShipmentAction, { ...fields, tripReference: "ZZ-ADM-B" })).status).toBe("error");
    expect((await run(updateHazmatShipmentAction, { ...fields, tripReference: "ZZ-ADM-A" })).status).toBe("success");

    const linked = await db.hazmatShipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(linked.customerAccountId).toBe(basicsA.customerId);
    expect(linked.tripId).not.toBeNull();

    const vehicle = await db.vehicle.create({ data: { tenantId: a.id, code: "ZZ-VH", plate: `HZ-${a.id.slice(0, 6)}`, type: "CAMION" } });
    const driver = await db.driver.create({ data: { tenantId: a.id, code: "ZZ-DR", name: "Uno", license: "L" } });
    const gate = () =>
      checkDispatchGates({
        tenantId: a.id, tripId: linked.tripId!, serviceType: { code: "X", name: "X" },
        vehicle, equipment: null, driver, now: new Date(),
      });
    expect(await gate()).toMatchObject({ ok: false, message: expect.stringContaining("ZZ-HZ-1") });
    await db.hazmatShipment.update({ where: { id: shipment.id }, data: { approvedAt: new Date() } });
    expect(await gate()).toMatchObject({ ok: true });
  });
});

describe("documentos de cumplimiento (BD real)", () => {
  it("uno vigente vuelve a pendiente al editarlo; el de otra empresa no se toca", async () => {
    const make = (tenantId: string) =>
      db.complianceDocument.create({
        data: { tenantId, entityType: "TERMINAL", entityId: "MIT", documentType: "Permiso", name: "ZZ permiso", status: "VIGENTE" },
      });
    const own = await make(a.id);
    const foreign = await make(b.id);
    const fields = { entityType: "TERMINAL", entityId: "MIT", documentType: "Permiso", name: "ZZ permiso corregido", criticality: "MEDIA" };

    expect((await run(updateComplianceDocumentAction, { ...fields, documentId: foreign.id })).status).toBe("error");
    expect((await run(updateComplianceDocumentAction, { ...fields, documentId: own.id })).status).toBe("success");
    expect(await db.complianceDocument.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({
      name: "ZZ permiso corregido", status: "PENDIENTE", verifiedById: null,
    });
    expect(await db.complianceDocument.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ name: "ZZ permiso", status: "VIGENTE" });
  });
});

describe("órdenes de mantenimiento (BD real)", () => {
  it("edita la orden abierta propia; ni la cerrada ni la de otra empresa", async () => {
    const make = (tenantId: string, status: "PROGRAMADO" | "COMPLETADO") =>
      db.maintenanceOrder.create({
        data: { tenantId, assetType: "VEHICULO", assetCode: "ZZ-VH", type: "PREVENTIVO", status, description: "Original" },
      });
    const own = await make(a.id, "PROGRAMADO");
    const closed = await make(a.id, "COMPLETADO");
    const foreign = await make(b.id, "PROGRAMADO");
    const fields = { description: "Corregida", provider: "Taller Sur", scheduledAt: "2027-02-01" };

    expect((await run(updateMaintenanceOrderAction, { ...fields, orderId: closed.id })).status).toBe("error");
    expect((await run(updateMaintenanceOrderAction, { ...fields, orderId: foreign.id })).status).toBe("error");
    expect((await run(updateMaintenanceOrderAction, { ...fields, orderId: own.id })).status).toBe("success");
    expect(await db.maintenanceOrder.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject(
      { description: "Corregida", provider: "Taller Sur", scheduledAt: new Date("2027-02-01") },
    );
    expect((await db.maintenanceOrder.findUniqueOrThrow({ where: { id: foreign.id } })).description).toBe("Original");
  });
});
