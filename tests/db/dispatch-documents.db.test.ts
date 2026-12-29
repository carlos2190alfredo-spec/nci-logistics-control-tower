import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { createBasics, createTestTenant, createTestUser, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * ADR-087 (despacho): «Bloquea el despacho» vale también para documentos de la empresa, del cliente y del contenedor
 * del viaje; y las excepciones se aprueban sobre un activo o un viaje que existen en la empresa.
 */
const session = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission: async () => session.current }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { createComplianceDocumentAction } from "@/lib/server/compliance-actions";
import { checkDispatchGates } from "@/lib/server/dispatch-gates";
import { approveComplianceExceptionAction } from "@/lib/server/exception-actions";

const db = connectTestDb();
const PAST = new Date("2026-01-01T00:00:00Z");
let tenant: TestTenant;
let other: TestTenant;
let basics: TenantBasics;
const users: string[] = [];
let tripId: string;
let foreignTripId: string;

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const gates = async () => {
  const [vehicle, driver] = await Promise.all([
    db.vehicle.findFirstOrThrow({ where: { tenantId: tenant.id, code: "V-DOC" } }),
    db.driver.findFirstOrThrow({ where: { tenantId: tenant.id, code: "C-DOC" } }),
  ]);
  return checkDispatchGates({ tenantId: tenant.id, tripId, serviceType: { code: "X", name: "X" }, vehicle, equipment: null, driver, now: new Date() });
};

const expired = (entityType: "TENANT" | "CLIENTE" | "CONTENEDOR" | "CONDUCTOR", entityId: string, name: string, tenantId = tenant.id) =>
  db.complianceDocument.create({
    data: { tenantId, entityType, entityId, documentType: "Permiso", name, status: "VIGENTE", blocksDispatch: true, expiresAt: PAST },
  });

const approve = (values: Record<string, string>) =>
  approveComplianceExceptionAction(tenant.slug, idleActionResult, form({ gate: "COMPLIANCE", justification: "motivo de la prueba", ...values }));

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  other = await createTestTenant(db, { planCode: "PROFESSIONAL" });
  basics = await createBasics(db, tenant.id);
  const otherBasics = await createBasics(db, other.id);
  const user = await createTestUser(db, "docs-owner");
  users.push(user.id);
  await db.vehicle.create({ data: { tenantId: tenant.id, code: "V-DOC", plate: "DOC-1", type: "CAMION" } });
  await db.driver.create({ data: { tenantId: tenant.id, code: "C-DOC", name: "Conductor", license: "L" } });
  await db.vehicle.create({ data: { tenantId: other.id, code: "V-AJENO", plate: "AJ-1", type: "CAMION" } });
  const request = await db.serviceRequest.create({
    data: {
      tenantId: tenant.id, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "SOL-DOC",
      origin: "A", destination: "B", requestedDate: new Date("2027-01-10T12:00:00Z"), cargoDetails: { container: { number: "MSCU7654321" } },
    },
  });
  const trip = (tenantId: string, ids: TenantBasics, reference: string, serviceRequestId?: string) =>
    db.trip.create({
      data: {
        tenantId, customerAccountId: ids.customerId, serviceTypeId: ids.serviceTypeId, reference, serviceRequestId,
        origin: "A", destination: "B", scheduledAt: new Date("2027-01-10T12:00:00Z"), status: "SCHEDULED",
      },
    });
  tripId = (await trip(tenant.id, basics, "DOC-1", request.id)).id;
  foreignTripId = (await trip(other.id, otherBasics, "DOC-AJENO")).id;
  await db.container.create({
    data: { tenantId: tenant.id, reference: "CT-DOC", containerNumber: "TGHU1111111", operationType: "IMPORTACION", tripId },
  });
  session.current = { user: { id: user.id, name: "Dueño" }, tenant: { id: tenant.id, slug: tenant.slug }, membership: { role: "TENANT_OWNER" } };
});

beforeEach(async () => {
  await db.complianceDocument.deleteMany({ where: { tenantId: { in: [tenant.id, other.id] } } });
  await db.complianceException.deleteMany({ where: { tenantId: tenant.id } });
});

afterAll(async () => {
  await destroyTestTenant(db, tenant.id);
  await destroyTestTenant(db, other.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("documentos de la empresa, del cliente y del contenedor", () => {
  it.each([
    ["TENANT", "Mi empresa"],
    ["CLIENTE", "cli-base"],
    ["CLIENTE", "Cliente base"],
    ["CONTENEDOR", "ct-doc"],
    ["CONTENEDOR", "TGHU1111111"],
    ["CONTENEDOR", "mscu7654321"],
  ] as const)("uno vencido de %s «%s» impide asignar", async (type, entityId) => {
    await expired(type, entityId, "Permiso vencido");
    const result = await gates();
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ message: expect.stringContaining("Documentos de cumplimiento bloqueantes: Permiso vencido") });
  });

  it("no bloquea por otro cliente, otro contenedor ni otra empresa", async () => {
    await expired("CLIENTE", "OTRO-CLIENTE", "Ajeno 1");
    await expired("CONTENEDOR", "CAIU0000000", "Ajeno 2");
    await expired("TENANT", "La otra", "Ajeno 3", other.id);
    expect((await gates()).ok).toBe(true);
  });

  it("uno sin verificar y sin vencer solo avisa", async () => {
    await db.complianceDocument.create({
      data: { tenantId: tenant.id, entityType: "TENANT", entityId: "Mi empresa", documentType: "Permiso", name: "Por revisar", blocksDispatch: true },
    });
    expect(await gates()).toMatchObject({ ok: true, unverifiedNotice: expect.stringContaining("sin verificar: Por revisar") });
  });

  it("solo una excepción del viaje los levanta; la de un activo no", async () => {
    await expired("TENANT", "Mi empresa", "Permiso de operación");
    expect(await approve({ scope: "ASSET", targetKey: "VEHICULO:V-DOC" })).toMatchObject({ status: "success" });
    expect((await gates()).ok).toBe(false);
    expect(await approve({ scope: "TRIP", targetKey: tripId })).toMatchObject({ status: "success" });
    expect((await gates()).ok).toBe(true);
  });

  it("al registrar, el cliente debe existir y la marca no se guarda donde no tiene efecto", async () => {
    const register = (values: Record<string, string>) =>
      createComplianceDocumentAction(tenant.slug, idleActionResult, form({ documentType: "Permiso", name: "Permiso nuevo", blocksDispatch: "on", ...values }));

    expect(await register({ entityType: "CLIENTE", entityId: "Nadie" })).toMatchObject({ status: "error", message: "No hay un cliente con ese código o nombre." });
    expect(await register({ entityType: "CLIENTE", entityId: "cli-base" })).toMatchObject({ status: "success" });
    expect(await register({ entityType: "PROVEEDOR", entityId: "Taller" })).toMatchObject({ status: "success" });
    expect(await register({ entityType: "CONTENEDOR", entityId: "NOEXISTE123" })).toMatchObject({
      status: "success",
      message: expect.stringContaining("ningún contenedor registrado"),
    });
    const docs = await db.complianceDocument.findMany({ where: { tenantId: tenant.id }, orderBy: { createdAt: "asc" } });
    expect(docs.map((doc) => [doc.entityType, doc.entityId, doc.blocksDispatch])).toEqual([
      ["CLIENTE", "CLI-BASE", true],
      ["PROVEEDOR", "Taller", false],
      ["CONTENEDOR", "NOEXISTE123", true],
    ]);
  });
});

describe("excepciones: el objetivo se comprueba en el servidor", () => {
  it.each([
    ["ASSET", "VEHICULO:V-AJENO", "Elija un activo de la lista."],
    ["ASSET", "V-DOC", "Elija un activo de la lista."],
    ["TRIP", "DOC-1", "Elija un viaje de la lista."],
  ])("%s «%s» se rechaza", async (scope, targetKey, message) => {
    expect(await approve({ scope, targetKey })).toMatchObject({ status: "error", message });
    expect(await db.complianceException.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("un viaje de otra empresa se rechaza, y el conductor no admite excepción de mantenimiento", async () => {
    expect(await approve({ scope: "TRIP", targetKey: foreignTripId })).toMatchObject({ status: "error" });
    expect(await approve({ gate: "MAINTENANCE", scope: "ASSET", targetKey: "CONDUCTOR:C-DOC" })).toMatchObject({ status: "error" });
    expect(await db.complianceException.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});
