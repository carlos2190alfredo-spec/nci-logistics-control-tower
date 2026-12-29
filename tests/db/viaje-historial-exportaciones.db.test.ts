import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, currentSession, type Member } from "./helpers/session";
import { createBasics, createTestTenant, destroyTestTenant, destroyTestUsers, sweepStaleTestTenants, type TenantBasics, type TestTenant } from "./helpers/tenants";

/**
 * Parte C del plan de la plataforma: ficha del viaje, historial con filtros, buscadores, descargas, datos de la
 * empresa y cargos en disputa. Todo contra PostgreSQL real y con las guardas de sesión reales.
 */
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

import { GET as exportCsv } from "@/app/api/t/[tenantSlug]/export/[kind]/route";
import { parseTripFilters } from "@/lib/domain/trip-filters";
import { idleActionResult } from "@/lib/server/action-result";
import { getCompliancePage } from "@/lib/server/compliance-data";
import {
  closeContainerChargeAction,
  disputeContainerChargeAction,
  resolveContainerChargeDisputeAction,
  transferContainerChargeAction,
  voidContainerChargeAction,
} from "@/lib/server/container-actions";
import { getContainersPage } from "@/lib/server/container-data";
import { searchTenantRecords } from "@/lib/server/global-search";
import { getHazmatPage } from "@/lib/server/hazmat-data";
import { getMaintenanceOrders } from "@/lib/server/maintenance-data";
import { updateCompanyDataAction } from "@/lib/server/settings-actions";
import { getTenantActiveTripsPage, getTenantClosedTripsPage, getTenantRequests } from "@/lib/server/tenant-dashboard-data";
import { getTripDetail } from "@/lib/server/trip-detail-data";

const db = connectTestDb();
let tenant: TestTenant;
let other: TestTenant;
let starter: TestTenant;
let basics: TenantBasics;
let otherBasics: TenantBasics;
let owner: Member;
let dispatcher: Member;
let finance: Member;
let otherOwner: Member;
let starterOwner: Member;

const ids = { closed: "", cancelled: "", active: "", foreign: "", customer: "", driver: "", vehicle: "", equipment: "", container: "" };

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const download = async (member: Member, target: TestTenant, kind: string, query = "") => {
  actAs(member);
  const response = await exportCsv(new Request(`http://localhost/api/t/${target.slug}/export/${kind}?${query}`), {
    params: Promise.resolve({ tenantSlug: target.slug, kind }),
  });
  return { status: response.status, body: await response.text(), filename: response.headers.get("content-disposition") ?? "" };
};

function trip(target: TestTenant, base: TenantBasics, reference: string, extra: Record<string, unknown> = {}) {
  return db.trip.create({
    data: {
      tenantId: target.id, customerAccountId: base.customerId, serviceTypeId: base.serviceTypeId, reference,
      origin: "Colón", destination: "Balboa", scheduledAt: new Date("2026-11-10T15:00:00Z"), status: "CLOSED", ...extra,
    },
  });
}

beforeAll(async () => {
  await sweepStaleTestTenants(db);
  tenant = await createTestTenant(db, { planCode: "ENTERPRISE" });
  other = await createTestTenant(db, { planCode: "ENTERPRISE" });
  starter = await createTestTenant(db, { planCode: "STARTER" });
  basics = await createBasics(db, tenant.id);
  otherBasics = await createBasics(db, other.id);
  owner = await createMember(db, tenant.id, "TENANT_OWNER");
  dispatcher = await createMember(db, tenant.id, "DISPATCHER");
  finance = await createMember(db, tenant.id, "FINANCE", { mfa: true });
  otherOwner = await createMember(db, other.id, "TENANT_OWNER");
  starterOwner = await createMember(db, starter.id, "TENANT_OWNER");

  const tenantId = tenant.id;
  ids.customer = (await db.customerAccount.create({ data: { tenantId, code: "CLI-N", name: "Importadora Ñandú" } })).id;
  ids.driver = (await db.driver.create({ data: { tenantId, code: "DR-1", name: "Marta Ruiz", license: "L-1" } })).id;
  ids.vehicle = (await db.vehicle.create({ data: { tenantId, code: "CAM-9", plate: "XY9999", type: "Camión" } })).id;
  ids.equipment = (await db.equipment.create({ data: { tenantId, code: "CHS-3", plate: "CH0003", type: "Chasis" } })).id;

  ids.closed = (await trip(tenant, basics, "PC-CERRADO", { driverId: ids.driver, vehicleId: ids.vehicle, equipmentId: ids.equipment })).id;
  ids.cancelled = (await trip(tenant, basics, "PC-ANULADO", {
    status: "CANCELLED", customerAccountId: ids.customer, origin: "=1+1", scheduledAt: new Date("2026-12-05T15:00:00Z"),
  })).id;
  ids.active = (await trip(tenant, basics, "PC-ACTIVO", { status: "ASSIGNED", vehicleId: ids.vehicle, scheduledAt: new Date("2026-12-20T15:00:00Z") })).id;
  ids.foreign = (await trip(other, otherBasics, "PC-AJENO")).id;

  await db.tripFinancialEntry.create({ data: { tenantId, tripId: ids.closed, kind: "INGRESO", category: "TARIFA_BASE", amount: "100.00", currency: "USD" } });
  await db.tripBillingMark.create({ data: { tenantId, tripId: ids.closed, amountMinor: 10000, invoiceRef: "F-77" } });
  await db.incident.create({ data: { tenantId, tripId: ids.closed, category: "Demora", internalDescription: "Fila en puerto", rootCause: "Sistema caído" } });
  ids.container = (await db.container.create({
    data: {
      tenantId, reference: "CT-100", operationType: "IMPORTACION", containerNumber: "MSKU1234567", booking: "BK-777",
      customerAccountId: ids.customer, tripId: ids.closed,
    },
  })).id;
  await db.hazmatShipment.create({ data: { tenantId, reference: "HZ-55", productName: "Diésel marino", customerAccountId: ids.customer } });
  await db.maintenanceOrder.create({ data: { tenantId, assetType: "VEHICULO", assetCode: "CAM-9", type: "CORRECTIVO", description: "Cambio de frenos" } });
  await db.complianceDocument.create({ data: { tenantId, entityType: "VEHICULO", entityId: "CAM-9", documentType: "Póliza", name: "Seguro anual" } });
  await db.serviceRequest.create({
    data: {
      tenantId, customerAccountId: basics.customerId, serviceTypeId: basics.serviceTypeId, reference: "SR-1", origin: "Colón",
      destination: "David", requestedDate: new Date("2026-12-22T12:00:00Z"), status: "REQUESTED",
      cargoDetails: { container: { number: "TGHU7654321" } },
    },
  });
});

afterAll(async () => {
  currentSession.token = "";
  for (const id of [tenant.id, other.id, starter.id]) await destroyTestTenant(db, id);
  await destroyTestUsers(db, [owner, dispatcher, finance, otherOwner, starterOwner].map((member) => member.userId));
  await db.$disconnect();
});

describe("ficha del viaje", () => {
  const all = ["containers", "hazmat", "finance"] as const;

  it("abre un viaje cerrado con lo que el rol puede ver", async () => {
    const full = await getTripDetail({ tenantId: tenant.id, role: "TENANT_OWNER" }, ids.closed, all);
    expect(full).toMatchObject({ reference: "PC-CERRADO", driver: { name: "Marta Ruiz" }, vehicle: { plate: "XY9999" } });
    expect(full!.finance!.entries).toHaveLength(1);
    expect(full!.containers).toHaveLength(1);
    expect(full!.files).toEqual([]);

    const dispatch = await getTripDetail({ tenantId: tenant.id, role: "DISPATCHER" }, ids.closed, all);
    expect(dispatch!.finance).toBeNull();
    expect(dispatch!.files).toBeNull();
    expect((await getTripDetail({ tenantId: tenant.id, role: "TENANT_OWNER" }, ids.closed, []))!.containers).toBeNull();
  });

  it("un viaje de otra empresa o un identificador mal escrito no existen", async () => {
    expect(await getTripDetail({ tenantId: tenant.id, role: "TENANT_OWNER" }, ids.foreign, all)).toBeNull();
    expect(await getTripDetail({ tenantId: tenant.id, role: "TENANT_OWNER" }, "abc", all)).toBeNull();
  });
});

describe("historial con filtros", () => {
  const history = async (params: Record<string, string>) => {
    const filters = parseTripFilters(params, { history: true, now: new Date("2026-12-29T12:00:00Z") });
    const page = await getTenantClosedTripsPage({ tenantId: tenant.id, role: "TENANT_OWNER" }, { page: 1, filters });
    return page.trips.map((row) => row.reference).sort();
  };

  it("filtra por cliente, conductor, unidad, estado y fechas", async () => {
    expect(await history({})).toEqual(["PC-ANULADO", "PC-CERRADO"]);
    expect(await history({ cliente: ids.customer })).toEqual(["PC-ANULADO"]);
    expect(await history({ conductor: ids.driver })).toEqual(["PC-CERRADO"]);
    expect(await history({ unidad: `v-${ids.vehicle}` })).toEqual(["PC-CERRADO"]);
    expect(await history({ unidad: `e-${ids.equipment}` })).toEqual(["PC-CERRADO"]);
    expect(await history({ estado: "CANCELLED" })).toEqual(["PC-ANULADO"]);
    expect(await history({ desde: "2026-11-01", hasta: "2026-11-30" })).toEqual(["PC-CERRADO"]);
  });
});

describe("buscadores", () => {
  const me = () => ({ tenantId: tenant.id, role: "TENANT_OWNER" as const });

  it("cada lista encuentra lo suyo y nada de otra empresa", async () => {
    const now = new Date();
    for (const text of ["ñandú", "bk-777", "MSKU123"]) expect((await getContainersPage(tenant.id, 1, now, text)).total).toBe(1);
    expect((await getContainersPage(other.id, 1, now, "MSKU123")).total).toBe(0);
    expect((await getContainersPage(tenant.id, 1, now, "%")).total).toBe(0);
    expect((await getHazmatPage(tenant.id, 1, "diésel")).total).toBe(1);
    expect((await getHazmatPage(other.id, 1, "diésel")).total).toBe(0);
    expect(await getMaintenanceOrders(tenant.id, "frenos")).toHaveLength(1);
    expect(await getMaintenanceOrders(tenant.id, "llantas")).toHaveLength(0);
    expect((await getCompliancePage(tenant.id, 1, now, "seguro")).total).toBe(1);
    expect((await getCompliancePage(tenant.id, 1, now, "cédula")).total).toBe(0);
    expect(await getTenantRequests(me(), "TGHU765")).toHaveLength(1);
    expect(await getTenantRequests(me(), "zzz")).toHaveLength(0);
    const active = await getTenantActiveTripsPage(me(), { page: 1, phase: null, search: "xy9999" });
    expect(active.trips.map((row) => row.reference)).toEqual(["PC-ACTIVO"]);
    expect((await getTenantActiveTripsPage(me(), { page: 1, phase: null, search: "marta" })).trips).toHaveLength(0);
  });

  it("la búsqueda global incluye contenedores y lleva a su ficha", async () => {
    const hits = await searchTenantRecords({ tenantId: tenant.id, tenantSlug: tenant.slug, role: "DISPATCHER" }, "BK-777");
    expect(hits).toMatchObject([{ kind: "container", href: `/t/${tenant.slug}/containers/${ids.container}` }]);
    expect(await searchTenantRecords({ tenantId: other.id, tenantSlug: other.slug, role: "TENANT_OWNER" }, "BK-777")).toEqual([]);
    expect(await searchTenantRecords({ tenantId: tenant.id, tenantSlug: tenant.slug, role: "DRIVER" }, "BK-777")).toEqual([]);
  });
});

describe("descargas", () => {
  it("viajes: entrega justo lo filtrado, sin fórmulas activas y sin datos ajenos", async () => {
    const filtered = await download(owner, tenant, "trips", `alcance=historial&cliente=${ids.customer}`);
    expect(filtered.status).toBe(200);
    expect(filtered.filename).toContain(`${tenant.slug}-historial-de-viajes.csv`);
    expect(filtered.body).toContain("PC-ANULADO");
    expect(filtered.body).toContain("'=1+1");
    expect(filtered.body).not.toContain("PC-CERRADO");

    const everything = await download(owner, tenant, "trips");
    for (const expected of ["PC-CERRADO", "PC-ANULADO", "PC-ACTIVO", "XY9999", "Marta Ruiz"]) expect(everything.body).toContain(expected);
    expect(everything.body).not.toContain("PC-AJENO");

    const november = await download(owner, tenant, "trips", "desde=2026-11-01&hasta=2026-11-30");
    expect(november.body).toContain("PC-CERRADO");
    expect(november.body).not.toContain("PC-ACTIVO");

    expect((await download(owner, tenant, "trips", "desde=ayer")).status).toBe(400);
    expect((await download(owner, tenant, "trips", "cliente=1")).status).toBe(400);
  });

  it("incidencias con su seguimiento y cargos de contenedor con su estado", async () => {
    const incidents = await download(dispatcher, tenant, "incidents");
    for (const expected of ["Causa raíz", "Sistema caído", "Fecha límite", "PC-CERRADO"]) expect(incidents.body).toContain(expected);

    await db.containerCharge.create({ data: { tenantId: tenant.id, containerId: ids.container, type: "MANIOBRAS", notes: "Grúa" } });
    const charges = await download(dispatcher, tenant, "container-charges");
    for (const expected of ["CT-100", "MSKU1234567", "Importadora Ñandú", "PC-CERRADO", "Proyectado", "Grúa"]) expect(charges.body).toContain(expected);
  });

  it("facturado: solo quien ve finanzas y si el plan lo incluye", async () => {
    const billed = await download(finance, tenant, "billed");
    expect(billed.status).toBe(200);
    for (const expected of ["PC-CERRADO", "100.00", "7.00", "107.00", "F-77"]) expect(billed.body).toContain(expected);
    expect((await download(dispatcher, tenant, "billed")).status).toBe(403);
    expect((await download(starterOwner, starter, "billed")).status).toBe(404);
    expect((await download(starterOwner, starter, "container-charges")).status).toBe(404);
  });

  it("la actividad de la empresa: con filtros, solo la propia y solo para quien puede verla", async () => {
    await db.auditLog.create({ data: { tenantId: other.id, action: "export.csv", entity: "Tenant", entityId: "ajeno-123" } });
    const audit = await download(owner, tenant, "audit", "accion=export.csv");
    expect(audit.status).toBe(200);
    expect(audit.body).toContain("Archivo CSV descargado");
    // El correo identifica al autor aunque cambie su nombre.
    const author = await db.user.findUniqueOrThrow({ where: { id: owner.userId } });
    expect(audit.body).toContain(author.email);
    expect(audit.body).not.toContain("ajeno-123");
    expect((await download(dispatcher, tenant, "audit")).status).toBe(403);
  });
});

describe("datos de la empresa para el comprobante", () => {
  const values = { legalName: "Transportes del Istmo, S.A.", taxId: "155-9 DV 1", phone: "300-1111", address: "Vía España" };

  it("los guarda el propietario, quedan en la auditoría y no tocan a otra empresa", async () => {
    actAs(owner);
    expect(await updateCompanyDataAction(tenant.slug, idleActionResult, form(values))).toMatchObject({ status: "success" });
    const saved = await db.tenant.findUniqueOrThrow({ where: { id: tenant.id }, include: { branding: true } });
    expect(saved).toMatchObject({ legalName: values.legalName, taxId: values.taxId, branding: { phone: values.phone, address: values.address } });
    const entry = await db.auditLog.findFirstOrThrow({ where: { tenantId: tenant.id, action: "tenant.company_data.update" } });
    expect(entry.after).toMatchObject(values);
    expect((await db.tenant.findUniqueOrThrow({ where: { id: other.id } })).legalName).toBe(`ZZ DB ${other.slug} SA`);
  });

  it("vaciar un dato opcional lo quita; la razón social es obligatoria", async () => {
    actAs(owner);
    expect(await updateCompanyDataAction(tenant.slug, idleActionResult, form({ ...values, legalName: "" }))).toMatchObject({ status: "error" });
    expect(await updateCompanyDataAction(tenant.slug, idleActionResult, form({ ...values, phone: "" }))).toMatchObject({ status: "success" });
    expect((await db.tenantBranding.findUniqueOrThrow({ where: { tenantId: tenant.id } })).phone).toBeNull();
  });

  it("otro rol o la sesión de otra empresa no pueden", async () => {
    for (const member of [dispatcher, finance, otherOwner]) {
      actAs(member);
      await expect(updateCompanyDataAction(tenant.slug, idleActionResult, form(values))).rejects.toThrow();
    }
  });
});

describe("cargo de contenedor en disputa", () => {
  const charge = (status: "PROYECTADO" | "CERRADO" | "CONCILIADO") =>
    db.containerCharge.create({
      data: {
        tenantId: tenant.id, containerId: ids.container, type: "DEMURRAGE", status, notes: "Nota previa",
        ...(status === "PROYECTADO" ? {} : { actualAmount: "50.00", endAt: new Date() }),
      },
    });
  const read = (id: string) => db.containerCharge.findUniqueOrThrow({ where: { id } });
  const dispute = (chargeId: string) =>
    disputeContainerChargeAction(tenant.slug, idleActionResult, form({ chargeId, reason: "La naviera cobra de más" }));
  const resolve = (chargeId: string) =>
    resolveContainerChargeDisputeAction(tenant.slug, idleActionResult, form({ chargeId, resolution: "Aceptaron el reclamo" }));

  it("bloquea cerrar, anular y pasar al viaje hasta resolverla, y vuelve al estado anterior", async () => {
    actAs(owner);
    const target = await charge("CERRADO");
    expect(await dispute(target.id)).toMatchObject({ status: "success" });
    expect(await read(target.id)).toMatchObject({ status: "DISPUTADO", notes: "En disputa: La naviera cobra de más · Nota previa" });
    expect(await dispute(target.id)).toMatchObject({ status: "error" });

    const chargeId = target.id;
    expect(await closeContainerChargeAction(tenant.slug, idleActionResult, form({ chargeId }))).toMatchObject({ status: "error" });
    expect(await voidContainerChargeAction(tenant.slug, idleActionResult, form({ chargeId, reason: "No procede" }))).toMatchObject({ status: "error" });
    expect(await transferContainerChargeAction(tenant.slug, idleActionResult, form({ chargeId, side: "COBRO", tripReference: "PC-ACTIVO" }))).toMatchObject({ status: "error" });
    expect((await read(target.id)).status).toBe("DISPUTADO");

    expect(await resolve(target.id)).toMatchObject({ status: "success" });
    const after = await read(target.id);
    expect(after.status).toBe("CERRADO");
    expect(Number(after.actualAmount)).toBe(50);
    expect(after.notes).toContain("Disputa resuelta: Aceptaron el reclamo");
    expect(await resolve(target.id)).toMatchObject({ status: "error" });
    expect(
      await db.auditLog.count({ where: { tenantId: tenant.id, entityId: target.id, action: { startsWith: "container.charge.dispute" } } }),
    ).toBe(2);
  });

  it.each(["PROYECTADO", "CONCILIADO"] as const)("un cargo %s vuelve a ese estado", async (status) => {
    actAs(owner);
    const target = await charge(status);
    expect(await dispute(target.id)).toMatchObject({ status: "success" });
    expect(await resolve(target.id)).toMatchObject({ status: "success" });
    expect((await read(target.id)).status).toBe(status);
  });

  it("otra empresa no puede disputar ni resolver un cargo ajeno", async () => {
    const target = await charge("CERRADO");
    actAs(otherOwner);
    const foreign = form({ chargeId: target.id, reason: "No es mío", resolution: "No es mío" });
    expect(await disputeContainerChargeAction(other.slug, idleActionResult, foreign)).toMatchObject({ status: "error" });
    expect(await resolveContainerChargeDisputeAction(other.slug, idleActionResult, foreign)).toMatchObject({ status: "error" });
    expect((await read(target.id)).status).toBe("CERRADO");
  });
});
