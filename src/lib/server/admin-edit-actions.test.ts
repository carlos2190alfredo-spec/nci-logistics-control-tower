import { beforeEach, describe, expect, it, vi } from "vitest";

// Ediciones de administración y módulos: qué se guarda, qué se rechaza y que la empresa sale siempre del servidor.
const mocks = vi.hoisted(() => ({
  db: {
    tenantBranding: { findUnique: vi.fn(), upsert: vi.fn() },
    customerAccount: { findFirst: vi.fn() },
    trip: { findFirst: vi.fn() },
    container: { findFirst: vi.fn(), updateMany: vi.fn() },
    containerCharge: { findFirst: vi.fn(), updateMany: vi.fn() },
    hazmatShipment: { findFirst: vi.fn(), updateMany: vi.fn() },
    complianceDocument: { findFirst: vi.fn(), updateMany: vi.fn() },
    driver: { findFirst: vi.fn() },
    maintenanceOrder: { findFirst: vi.fn(), updateMany: vi.fn() },
    tenantPlan: { findUnique: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
  audit: vi.fn(),
  requirePlatformRole: vi.fn(),
  requireRecentIdentity: vi.fn(),
  hasPlanFeature: vi.fn(async () => true),
}));
const { db, audit, requirePlatformRole, requireRecentIdentity } = mocks;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/modules", () => ({ requireModuleEnabled: vi.fn() }));
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: mocks.requireRecentIdentity }));
vi.mock("@/lib/server/plan-features", async (original) => ({
  ...(await original<typeof import("@/lib/server/plan-features")>()),
  hasPlanFeature: mocks.hasPlanFeature,
}));
vi.mock("@/lib/server/hazmat-data", () => ({ computeHazmatReadiness: vi.fn(async () => ({ state: "CUMPLE" })) }));
vi.mock("@/lib/server/auth", () => {
  const session = async () => ({ user: { id: "user-1" }, tenant: { id: "tenant-1", name: "Acme" }, membership: { role: "TENANT_OWNER" } });
  return { requireTenantRole: vi.fn(session), requireTenantPermission: vi.fn(session), requirePlatformRole: mocks.requirePlatformRole };
});

import { updateComplianceDocumentAction } from "@/lib/server/compliance-actions";
import {
  closeContainerChargeAction,
  transferContainerChargeAction,
  updateContainerAction,
  voidContainerChargeAction,
} from "@/lib/server/container-actions";
import { recordHazmatQuantitiesAction, updateHazmatShipmentAction } from "@/lib/server/hazmat-actions";
import { updateMaintenanceOrderAction } from "@/lib/server/maintenance-actions";
import { updatePlanLimitsAction } from "@/lib/server/plan-actions";
import { updateBrandingAction } from "@/lib/server/settings-actions";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((run: (client: typeof db) => unknown) => run(db));
});

describe("marca de la empresa", () => {
  const brand = { wordmark: " Acme Cargo ", primary: "#0F2D46", footerText: "Acme, Colón" };

  it("guarda en la empresa de la sesión y lo anota", async () => {
    await expect(updateBrandingAction("acme", idle, form({ ...brand, tenantId: "otra" }))).resolves.toMatchObject({ status: "success" });
    const saved = { wordmark: "Acme Cargo", primary: "#0f2d46", footerText: "Acme, Colón" };
    expect(db.tenantBranding.upsert).toHaveBeenCalledWith({
      where: { tenantId: "tenant-1" },
      update: saved,
      create: { tenantId: "tenant-1", ...saved },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "tenant.branding.update", tenantId: "tenant-1" }), db);
  });

  it("sin marca propia en el plan no guarda", async () => {
    mocks.hasPlanFeature.mockResolvedValueOnce(false);
    await expect(updateBrandingAction("acme", idle, form(brand))).resolves.toMatchObject({ status: "error" });
    expect(db.tenantBranding.upsert).not.toHaveBeenCalled();
  });

  it("sin marca previa no anota un «antes» nulo, que la base rechazaría", async () => {
    db.tenantBranding.findUnique.mockResolvedValueOnce(null);
    await expect(updateBrandingAction("acme", idle, form(brand))).resolves.toMatchObject({ status: "success" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ before: undefined }), db);
  });

  it.each([
    [{ primary: "rojo" }, "primary"],
    [{ primary: "#fff" }, "primary"],
    [{ primary: "url(javascript:alert(1))" }, "primary"],
    [{ wordmark: "" }, "wordmark"],
    [{ footerText: "x".repeat(201) }, "footerText"],
  ])("rechaza sin guardar (%#)", async (override, field) => {
    const result = await updateBrandingAction("acme", idle, form({ ...brand, ...override }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.tenantBranding.upsert).not.toHaveBeenCalled();
  });
});

describe("corregir un contenedor", () => {
  const fields = { containerId: ID, reference: "CT-1", operationType: "IMPORTACION", size: "S40", type: "SECO" };
  beforeEach(() => {
    db.container.findFirst.mockResolvedValue({ id: ID, reference: "CT-0" });
    db.customerAccount.findFirst.mockResolvedValue({ id: ID });
    db.trip.findFirst.mockResolvedValue({ id: OTHER, customerAccountId: ID });
  });

  it("guarda el BL y el viaje, y toma el cliente del viaje", async () => {
    const result = await updateContainerAction("acme", idle, form({ ...fields, billOfLading: "BL-9", tripReference: "v-1", returnDeadline: "2026-05-04" }));
    expect(result).toMatchObject({ status: "success" });
    expect(db.container.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1" },
      data: expect.objectContaining({ billOfLading: "BL-9", tripId: OTHER, customerAccountId: ID, returnDeadline: new Date("2026-05-04") }),
    });
    expect(db.trip.findFirst.mock.calls[0][0].where.tenantId).toBe("tenant-1");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "container.update" }), db);
  });

  it.each([
    ["un cliente de otra empresa", () => db.customerAccount.findFirst.mockResolvedValue(null), { customerAccountId: OTHER }, "customerAccountId"],
    ["un viaje de otra empresa", () => db.trip.findFirst.mockResolvedValue(null), { tripReference: "AJENO" }, "tripReference"],
    [
      "un viaje de otro cliente",
      () => db.trip.findFirst.mockResolvedValue({ id: OTHER, customerAccountId: OTHER }),
      { customerAccountId: ID, tripReference: "V-2" },
      "tripReference",
    ],
  ])("no enlaza %s", async (_case, arrange, extra, field) => {
    arrange();
    const result = await updateContainerAction("acme", idle, form({ ...fields, ...extra }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.container.updateMany).not.toHaveBeenCalled();
  });

  it("guarda cita, límite de retiro, pesos, temperatura, consignatario y aduana", async () => {
    const extra = {
      appointmentAt: "2026-05-02T14:30", pickupDeadline: "2026-05-03", weightKg: "18000", tareKg: "2300", grossWeightKg: "20300",
      vgmKg: "20310", temperatureC: "-18,5", consignee: "Importadora Sol", customsAgent: "Agente A", customsOffice: "Manzanillo", customsRegime: "Definitiva",
    };
    await expect(updateContainerAction("acme", idle, form({ ...fields, ...extra }))).resolves.toMatchObject({ status: "success" });
    expect(db.container.updateMany.mock.calls[0]![0].data).toMatchObject({
      appointmentAt: new Date("2026-05-02T19:30:00Z"), pickupDeadline: new Date("2026-05-03"), weightKg: 18000, tareKg: 2300,
      grossWeightKg: 20300, vgmKg: 20310, temperatureC: -18.5, consignee: "Importadora Sol", customsRegime: "Definitiva",
    });
  });

  it.each([
    ["weightKg", "12,5"],
    ["temperatureC", "500"],
    ["appointmentAt", "mañana"],
  ])("rechaza %s = %s", async (field, value) => {
    const result = await updateContainerAction("acme", idle, form({ ...fields, [field]: value }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.container.updateMany).not.toHaveBeenCalled();
  });

  it("no toca un contenedor que no es de la empresa", async () => {
    db.container.findFirst.mockResolvedValue(null);
    await expect(updateContainerAction("acme", idle, form(fields))).resolves.toMatchObject({ status: "error" });
    expect(db.container.updateMany).not.toHaveBeenCalled();
  });
});

describe("anular un cargo de contenedor", () => {
  const charge = { id: ID, containerId: OTHER, status: "CERRADO", actualAmount: "150", billable: true, notes: "patio", endAt: null };
  const voidIt = () => voidContainerChargeAction("acme", idle, form({ chargeId: ID, reason: "duplicado" }));
  beforeEach(() => {
    db.containerCharge.findFirst.mockResolvedValue(charge);
    db.containerCharge.updateMany.mockResolvedValue({ count: 1 });
  });

  it("lo deja anulado, en cero y con el motivo, sin borrarlo", async () => {
    await expect(voidIt()).resolves.toMatchObject({ status: "success" });
    expect(db.containerCharge.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: { notIn: ["CONCILIADO", "ANULADO", "DISPUTADO"] } },
      data: expect.objectContaining({ status: "ANULADO", actualAmount: "0", billable: false, notes: "Anulado: duplicado · patio" }),
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "container.charge.void" }), db);
  });

  it.each([
    ["ya pasado a un viaje", { status: "CONCILIADO" }],
    ["ya anulado", { status: "ANULADO", actualAmount: "0", notes: "Anulado: error" }],
  ])("no toca un cargo %s", async (_case, override) => {
    db.containerCharge.findFirst.mockResolvedValue({ ...charge, ...override });
    await expect(voidIt()).resolves.toMatchObject({ status: "error" });
    expect(db.containerCharge.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["cerrar", closeContainerChargeAction, {}],
    ["cobrar", transferContainerChargeAction, { side: "COBRO", tripReference: "V-1" }],
  ])("un cargo anulado no se puede %s", async (_case, action, extra) => {
    db.containerCharge.findFirst.mockResolvedValue({ ...charge, status: "ANULADO", actualAmount: "0", currency: "USD" });
    await expect(action("acme", idle, form({ chargeId: ID, ...extra }))).resolves.toEqual(
      expect.objectContaining({ status: "error", message: "El cargo está anulado." }),
    );
    expect(db.containerCharge.updateMany).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("si se pasó al viaje mientras tanto, no lo anula ni lo anota", async () => {
    db.containerCharge.updateMany.mockResolvedValue({ count: 0 });
    await expect(voidIt()).resolves.toMatchObject({ status: "error" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("corregir una orden de carga peligrosa", () => {
  const shipment = {
    id: ID,
    status: "PROGRAMADA",
    approvedAt: new Date("2026-01-01"),
    productName: "Diesel",
    unNumber: "UN1202",
    hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES",
    quantity: "1000",
    unit: "galones",
    customerAccountId: null,
    tripId: null,
    driverCode: null,
    vehicleCode: null,
    tankCode: null,
    safetyDataSheetRef: null,
    authorizedRoute: null,
    authorizedSchedule: null,
    contingencyPlanRef: null,
    loadPoint: null,
    deliveryPoint: null,
    lot: null,
    emergencyContacts: null,
  };
  const same = { shipmentId: ID, productName: "Diesel", unNumber: "UN1202", hazardClass: "CLASE_3_LIQUIDOS_INFLAMABLES", quantity: "1000.000", unit: "galones" };
  beforeEach(() => {
    db.hazmatShipment.findFirst.mockResolvedValue(shipment);
    db.hazmatShipment.updateMany.mockResolvedValue({ count: 1 });
    db.customerAccount.findFirst.mockResolvedValue({ id: ID });
    db.trip.findFirst.mockResolvedValue({ id: OTHER, customerAccountId: ID });
  });

  it("en ruta anota lo despachado y el lote sin tocar la aprobación ni el estado", async () => {
    db.hazmatShipment.findFirst.mockResolvedValue({ ...shipment, status: "EN_TRANSITO", dispatchedQty: null, receivedQty: null });
    const result = await recordHazmatQuantitiesAction("acme", idle, form({ shipmentId: ID, dispatchedQty: "998.5", lot: "L-7" }));
    expect(result).toMatchObject({ status: "success" });
    expect(db.hazmatShipment.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "EN_TRANSITO" },
      data: { dispatchedQty: "998.5", lot: "L-7" },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "hazmat.quantities" }), db);
  });

  it.each([
    ["antes de despachar", "PROGRAMADA", { dispatchedQty: "10" }],
    ["lo recibido antes de llegar", "EN_TRANSITO", { receivedQty: "10" }],
    ["con el expediente cerrado", "EXPEDIENTE_CERRADO", { dispatchedQty: "10" }],
    ["una cantidad que no es número", "LLEGADA_DESTINO", { receivedQty: "diez" }],
  ])("no anota cantidades %s", async (_case, status, extra) => {
    db.hazmatShipment.findFirst.mockResolvedValue({ ...shipment, status, dispatchedQty: null, receivedQty: null });
    await expect(recordHazmatQuantitiesAction("acme", idle, form({ shipmentId: ID, ...extra }))).resolves.toMatchObject({ status: "error" });
    expect(db.hazmatShipment.updateMany).not.toHaveBeenCalled();
  });

  it("sin cambios no retira la aprobación", async () => {
    await expect(updateHazmatShipmentAction("acme", idle, form(same))).resolves.toMatchObject({ status: "success" });
    expect(db.hazmatShipment.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["el producto", { productName: "Jet-A" }, { productName: "Jet-A" }],
    ["el número UN", { unNumber: "UN1863" }, { unNumber: "UN1863" }],
    ["la clase", { hazardClass: "CLASE_2_GASES" }, { hazardClass: "CLASE_2_GASES" }],
    ["la cantidad", { quantity: "1200.5" }, { quantity: "1200.5" }],
    ["el viaje", { tripReference: "V-1" }, { tripId: OTHER, customerAccountId: ID }],
  ])("cambiar %s retira la aprobación", async (_case, extra, saved) => {
    await expect(updateHazmatShipmentAction("acme", idle, form({ ...same, ...extra }))).resolves.toMatchObject({ status: "success" });
    expect(db.hazmatShipment.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "PROGRAMADA" },
      data: expect.objectContaining({ ...saved, approvedAt: null, approvedById: null, status: "ELEGIBILIDAD_CALCULADA" }),
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "hazmat.update" }), db);
  });

  it.each([
    [{ quantity: "mucho" }, "quantity"],
    [{ productName: "" }, "productName"],
    [{ tripReference: "AJENO" }, "tripReference"],
  ])("rechaza sin guardar (%#)", async (extra, field) => {
    db.trip.findFirst.mockResolvedValue(null);
    const result = await updateHazmatShipmentAction("acme", idle, form({ ...same, ...extra }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.hazmatShipment.updateMany).not.toHaveBeenCalled();
  });
});

describe("editar un documento de cumplimiento", () => {
  const doc = {
    id: ID,
    status: "VIGENTE",
    entityType: "CONDUCTOR",
    entityId: "DR-1",
    documentType: "Licencia",
    name: "Licencia C",
    number: null,
    issuingAuthority: null,
    holder: null,
    issuedAt: null,
    expiresAt: new Date("2027-01-01"),
    criticality: "MEDIA",
    blocksDispatch: true,
    notes: null,
    alertDaysBefore: [3, 7, 15, 30, 60, 90, 120],
  };
  const same = {
    documentId: ID,
    entityType: "CONDUCTOR",
    entityId: "dr-1",
    documentType: "Licencia",
    name: "Licencia C",
    expiresAt: "2027-01-01",
    criticality: "MEDIA",
    blocksDispatch: "on",
  };
  const edit = (extra: Record<string, string>) => updateComplianceDocumentAction("acme", idle, form({ ...same, ...extra }));
  beforeEach(() => {
    db.complianceDocument.findFirst.mockResolvedValue(doc);
    db.complianceDocument.updateMany.mockResolvedValue({ count: 1 });
    db.driver.findFirst.mockResolvedValue({ code: "DR-1" });
  });

  it("cambiar solo los días de aviso no lo devuelve a Pendiente", async () => {
    await expect(edit({ alertDaysBefore: "45, 10" })).resolves.toMatchObject({ status: "success" });
    const { data } = db.complianceDocument.updateMany.mock.calls[0]![0];
    expect(data.alertDaysBefore).toEqual([45, 10]);
    expect(data.status).toBeUndefined();
  });

  it("uno verificado vuelve a Pendiente y pierde la firma", async () => {
    await expect(edit({ expiresAt: "2028-01-01" })).resolves.toMatchObject({ status: "success" });
    expect(db.complianceDocument.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "VIGENTE" },
      data: expect.objectContaining({ status: "PENDIENTE", verifiedById: null, verifiedAt: null, expiresAt: new Date("2028-01-01") }),
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "compliance.document.update" }), db);
  });

  it.each(["SUSPENDIDO", "RECHAZADO"])("uno en %s conserva el estado", async (status) => {
    db.complianceDocument.findFirst.mockResolvedValue({ ...doc, status });
    await expect(edit({ name: "Licencia C1" })).resolves.toMatchObject({ status: "success" });
    expect(db.complianceDocument.updateMany.mock.calls[0][0].data).not.toHaveProperty("status");
  });

  it("sin cambios no pierde la verificación", async () => {
    await expect(edit({})).resolves.toMatchObject({ status: "success" });
    expect(db.complianceDocument.updateMany).not.toHaveBeenCalled();
  });

  it("no acepta un conductor que no existe en la empresa", async () => {
    db.driver.findFirst.mockResolvedValue(null);
    await expect(edit({ entityId: "DR-9" })).resolves.toMatchObject({ status: "error", fieldErrors: { entityId: expect.any(String) } });
    expect(db.complianceDocument.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["de otra empresa", null],
    ["reemplazado", { ...doc, status: "REEMPLAZADO" }],
  ])("no toca un documento %s", async (_case, found) => {
    db.complianceDocument.findFirst.mockResolvedValue(found);
    await expect(edit({ name: "Otro" })).resolves.toMatchObject({ status: "error" });
    expect(db.complianceDocument.updateMany).not.toHaveBeenCalled();
  });
});

describe("editar una orden de mantenimiento", () => {
  const order = { id: ID, status: "PROGRAMADO", description: "Cambio de aceite", provider: null, scheduledAt: new Date("2026-06-01") };
  const fields = { orderId: ID, description: "Cambio de aceite y filtros", provider: "Taller Sur", scheduledAt: "2026-06-03" };
  beforeEach(() => {
    db.maintenanceOrder.findFirst.mockResolvedValue(order);
    db.maintenanceOrder.updateMany.mockResolvedValue({ count: 1 });
  });

  it("guarda descripción, proveedor y fecha en la empresa de la sesión", async () => {
    await expect(updateMaintenanceOrderAction("acme", idle, form(fields))).resolves.toMatchObject({ status: "success" });
    expect(db.maintenanceOrder.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "PROGRAMADO" },
      data: { description: fields.description, provider: "Taller Sur", scheduledAt: new Date("2026-06-03") },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "maintenance.update" }), db);
  });

  it.each([
    ["completada", { ...order, status: "COMPLETADO" }],
    ["cancelada", { ...order, status: "CANCELADO" }],
    ["de otra empresa", null],
  ])("no toca una orden %s", async (_case, found) => {
    db.maintenanceOrder.findFirst.mockResolvedValue(found);
    await expect(updateMaintenanceOrderAction("acme", idle, form(fields))).resolves.toMatchObject({ status: "error" });
    expect(db.maintenanceOrder.updateMany).not.toHaveBeenCalled();
  });
});

describe("límites de plan (plataforma)", () => {
  const plan = { id: ID, code: "STARTER", name: "Starter", maxUsers: 12, maxDrivers: 10, maxVehicles: 10, maxCustomers: 6, maxDocuments: 250 };
  const fields = { planId: ID, maxUsers: "12", maxDrivers: "10", maxVehicles: "3", maxCustomers: "6", maxDocuments: "250" };
  beforeEach(() => {
    requirePlatformRole.mockResolvedValue({ id: "admin-1", platformRole: "PLATFORM_SUPER_ADMIN" });
    requireRecentIdentity.mockResolvedValue(null);
    db.tenantPlan.findUnique.mockResolvedValue(plan);
  });

  it("guarda los topes, también al bajarlos, y deja constancia del cambio sin tocar datos de empresas", async () => {
    await expect(updatePlanLimitsAction(idle, form(fields))).resolves.toMatchObject({ status: "success" });
    expect(requirePlatformRole).toHaveBeenCalledWith(["PLATFORM_SUPER_ADMIN"]);
    expect(db.tenantPlan.update).toHaveBeenCalledWith({
      where: { id: ID },
      data: { maxUsers: 12, maxDrivers: 10, maxVehicles: 3, maxCustomers: 6, maxDocuments: 250 },
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform.plan.limits_update",
        before: { code: "STARTER", maxVehicles: 10 },
        after: { code: "STARTER", maxVehicles: 3 },
      }),
      db,
    );
  });

  it("sin ser dueño de la plataforma no escribe", async () => {
    requirePlatformRole.mockRejectedValue(new Error("REDIRECT:/login"));
    await expect(updatePlanLimitsAction(idle, form(fields))).rejects.toThrow("REDIRECT");
    expect(db.tenantPlan.update).not.toHaveBeenCalled();
  });

  it("sin identidad reciente no escribe", async () => {
    requireRecentIdentity.mockResolvedValue({ status: "error", message: "confirme que es usted" });
    await expect(updatePlanLimitsAction(idle, form(fields))).resolves.toMatchObject({ status: "error" });
    expect(db.tenantPlan.update).not.toHaveBeenCalled();
  });

  it.each([["0"], ["-1"], ["2.5"], ["muchos"], [""], ["10000000"]])("rechaza el tope «%s»", async (value) => {
    const result = await updatePlanLimitsAction(idle, form({ ...fields, maxUsers: value }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { maxUsers: expect.any(String) } });
    expect(db.tenantPlan.update).not.toHaveBeenCalled();
  });
});
