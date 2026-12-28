import { beforeEach, describe, expect, it, vi } from "vitest";

// Reglas de documentos (ADR-086): solo bloquean si lo dicen, respetan el módulo y se guardan en la empresa de la sesión.
const mocks = vi.hoisted(() => ({
  db: {
    complianceException: { findMany: vi.fn() },
    complianceDocument: { findMany: vi.fn() },
    complianceRule: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
    hazmatShipment: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
  audit: vi.fn(),
  isModuleEnabled: vi.fn(),
}));
const { db, audit, isModuleEnabled } = mocks;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/modules", () => ({ requireModuleEnabled: vi.fn(), isModuleEnabled: mocks.isModuleEnabled }));
vi.mock("@/lib/server/maintenance-data", () => ({ findBlockingOrderCodes: vi.fn(async () => []) }));
vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: vi.fn(async () => ({ user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "TENANT_OWNER" } })),
}));

import {
  createComplianceRuleAction,
  setComplianceRuleActiveAction,
  updateComplianceRuleAction,
} from "@/lib/server/compliance-rule-actions";
import { checkDispatchGates } from "@/lib/server/dispatch-gates";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const fields = { name: "Licencia del conductor", entityType: "CONDUCTOR", documentType: "Licencia", severity: "ALTA" };

beforeEach(() => {
  vi.clearAllMocks();
  isModuleEnabled.mockResolvedValue(true);
  db.$transaction.mockImplementation((run: (client: typeof db) => unknown) => run(db));
  db.complianceRule.create.mockResolvedValue({ id: ID });
  db.complianceException.findMany.mockResolvedValue([]);
  db.complianceDocument.findMany.mockResolvedValue([]);
  db.hazmatShipment.findMany.mockResolvedValue([]);
});

describe("guardar reglas", () => {
  it("crea en la empresa de la sesión, sin bloquear si no se marca", async () => {
    const result = await createComplianceRuleAction("acme", idle, form({ ...fields, tenantId: "otra", sourceUrl: "https://example.test/norma" }));
    expect(result).toMatchObject({ status: "success" });
    expect(db.complianceRule.create.mock.calls[0][0].data).toMatchObject({ tenantId: "tenant-1", blocks: false, documentType: "Licencia" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "compliance.rule.create" }), db);
  });

  it.each([
    ["un enlace que no es web", { sourceUrl: "javascript:alert(1)" }, "sourceUrl"],
    ["una verificación futura", { verifiedAt: "2999-01-01" }, "verifiedAt"],
    ["una unidad que no es de la flota", { entityType: "TERMINAL" }, "entityType"],
    ["sin documento", { documentType: "" }, "documentType"],
  ])("rechaza %s", async (_case, override, field) => {
    const result = await createComplianceRuleAction("acme", idle, form({ ...fields, ...override }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.complianceRule.create).not.toHaveBeenCalled();
  });

  it("no edita una regla que no es de la empresa", async () => {
    db.complianceRule.findFirst.mockResolvedValue(null);
    await expect(updateComplianceRuleAction("acme", idle, form({ ...fields, ruleId: ID }))).resolves.toMatchObject({ status: "error" });
    expect(db.complianceRule.findFirst).toHaveBeenCalledWith({ where: { id: ID, tenantId: "tenant-1" } });
    expect(db.complianceRule.updateMany).not.toHaveBeenCalled();
  });

  it("desactiva solo dentro de la empresa y lo anota", async () => {
    db.complianceRule.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const off = () => setComplianceRuleActiveAction("acme", idle, form({ ruleId: ID, active: "false" }));
    await expect(off()).resolves.toMatchObject({ status: "success" });
    expect(db.complianceRule.updateMany).toHaveBeenCalledWith({ where: { id: ID, tenantId: "tenant-1", active: true }, data: { active: false } });
    await expect(off()).resolves.toMatchObject({ status: "error" });
    expect(audit).toHaveBeenCalledTimes(1);
  });
});

describe("asignar con una regla sin cumplir", () => {
  const gates = () =>
    checkDispatchGates({
      tenantId: "tenant-1",
      tripId: "trip-1",
      serviceType: { code: "GENERAL", name: "General" },
      vehicle: { code: "VH-1", plate: "AB1", status: "AVAILABLE" } as never,
      equipment: null,
      driver: { code: "DR-1", status: "AVAILABLE", authorizations: [] } as never,
      now: new Date(),
    });
  const rule = (blocks: boolean) => [{ id: ID, ...fields, blocks, active: true, effectiveFrom: null }];

  it("sin «bloquea» solo avisa", async () => {
    db.complianceRule.findMany.mockResolvedValue(rule(false));
    await expect(gates()).resolves.toMatchObject({ ok: true, unverifiedNotice: expect.stringContaining("Licencia (conductor DR-1)") });
    expect(db.complianceRule.findMany.mock.calls[0][0].where).toMatchObject({ tenantId: "tenant-1", active: true });
  });

  it("con «bloquea» no asigna, salvo excepción aprobada", async () => {
    db.complianceRule.findMany.mockResolvedValue(rule(true));
    await expect(gates()).resolves.toMatchObject({ ok: false, message: expect.stringContaining("Licencia (conductor DR-1)") });
    db.complianceException.findMany.mockResolvedValue([
      { gate: "COMPLIANCE", scope: "TRIP", targetKey: "trip-1", expiresAt: null, revokedAt: null },
    ]);
    await expect(gates()).resolves.toMatchObject({ ok: true });
  });

  it("con Cumplimiento apagado no avisa ni bloquea", async () => {
    db.complianceRule.findMany.mockResolvedValue(rule(true));
    isModuleEnabled.mockResolvedValue(false);
    await expect(gates()).resolves.toMatchObject({ ok: true, unverifiedNotice: "" });
  });
});
