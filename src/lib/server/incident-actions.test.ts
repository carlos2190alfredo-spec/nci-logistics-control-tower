import { beforeEach, describe, expect, it, vi } from "vitest";

// Seguimiento de incidencias (ADR-065): quién puede, con qué nota y qué queda guardado.
const db = {
  incident: { findFirst: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn((run: (client: unknown) => unknown): unknown => run(db)),
};
const session = { user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "DISPATCHER" } };
const { audit, requireTenantRole } = vi.hoisted(() => ({ audit: vi.fn(), requireTenantRole: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/auth", () => ({ requireTenantRole }));

import { followUpIncidentAction } from "@/lib/server/incident-actions";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const run = (fields: Record<string, string>) => followUpIncidentAction("acme", idle, form({ incidentId: ID, ...fields }));

beforeEach(() => {
  vi.clearAllMocks();
  requireTenantRole.mockResolvedValue(session);
  db.incident.findFirst.mockResolvedValue({ id: ID, status: "OPEN", resolution: null });
  db.incident.updateMany.mockResolvedValue({ count: 1 });
});

describe("followUpIncidentAction", () => {
  it("solo propietario, administrador, gerente de operaciones y despachador", async () => {
    await run({ status: "IN_PROGRESS", note: "Se llamó al cliente" });
    expect(requireTenantRole).toHaveBeenCalledWith("acme", ["TENANT_OWNER", "TENANT_ADMIN", "OPERATIONS_MANAGER", "DISPATCHER"]);
  });

  it("guarda estado y nota, filtrando por la empresa de la sesión, y lo audita", async () => {
    await expect(run({ status: "RESOLVED", note: "  Se entregó con la unidad de relevo  " })).resolves.toMatchObject({ status: "success" });
    expect(db.incident.findFirst.mock.calls[0][0].where).toEqual({ id: ID, tenantId: "tenant-1" });
    expect(db.incident.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "OPEN" },
      data: { status: "RESOLVED", resolution: "Se entregó con la unidad de relevo" },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "incident.resolve", entityId: ID }), db);
  });

  it.each([
    ["sin nota", { status: "RESOLVED" }, "note"],
    ["nota de dos letras", { status: "RESOLVED", note: "ok" }, "note"],
    ["estado que no existe en el formulario", { status: "CLOSED", note: "Se cerró el caso" }, "status"],
  ])("%s: no guarda y conserva lo escrito", async (_case, fields, field) => {
    await expect(run(fields)).resolves.toMatchObject({ status: "error", fieldErrors: { [field]: expect.any(String) } });
    expect(db.incident.updateMany).not.toHaveBeenCalled();
  });

  it.each(["RESOLVED", "CLOSED"])("una incidencia %s ya no se modifica", async (current) => {
    db.incident.findFirst.mockResolvedValue({ id: ID, status: current, resolution: "hecho" });
    await expect(run({ status: "IN_PROGRESS", note: "Otra vez abierta" })).resolves.toMatchObject({ status: "error" });
    expect(db.incident.updateMany).not.toHaveBeenCalled();
  });

  it("de otra empresa: no existe", async () => {
    db.incident.findFirst.mockResolvedValue(null);
    await expect(run({ status: "RESOLVED", note: "Nota suficiente" })).resolves.toMatchObject({ status: "error" });
    expect(db.incident.updateMany).not.toHaveBeenCalled();
  });

  it("si alguien más la cambió primero, no la pisa ni la audita", async () => {
    db.incident.updateMany.mockResolvedValue({ count: 0 });
    await expect(run({ status: "RESOLVED", note: "Nota suficiente" })).resolves.toMatchObject({ status: "error" });
    expect(audit).not.toHaveBeenCalled();
  });
});
