import { beforeEach, describe, expect, it, vi } from "vitest";

// Seguimiento de incidencias (ADR-065): quién puede, con qué nota y qué queda guardado.
const db = {
  incident: { findFirst: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn((run: (client: unknown) => unknown): unknown => run(db)),
};
const session = { user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "DISPATCHER" } };
const { audit, requireTenantPermission } = vi.hoisted(() => ({ audit: vi.fn(), requireTenantPermission: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/auth", () => ({ requireTenantPermission }));

import { incidentDueAt, isIncidentOverdue, overdueIncidentWhere } from "@/lib/domain/incident-followup";
import { followUpIncidentAction, updateIncidentDetailsAction } from "@/lib/server/incident-actions";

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
  requireTenantPermission.mockResolvedValue(session);
  db.incident.findFirst.mockResolvedValue({ id: ID, status: "OPEN", resolution: null });
  db.incident.updateMany.mockResolvedValue({ count: 1 });
});

describe("followUpIncidentAction", () => {
  it("solo propietario, administrador, gerente de operaciones y despachador", async () => {
    await run({ status: "IN_PROGRESS", note: "Se llamó al cliente" });
    expect(requireTenantPermission).toHaveBeenCalledWith("acme", "tenant.incidents.followUp");
  });

  it("guarda estado y nota, filtrando por la empresa de la sesión, y lo audita", async () => {
    await expect(run({ status: "RESOLVED", note: "  Se entregó con la unidad de relevo  " })).resolves.toMatchObject({ status: "success" });
    expect(db.incident.findFirst.mock.calls[0][0].where).toEqual({ id: ID, tenantId: "tenant-1" });
    expect(db.incident.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "OPEN" },
      data: { status: "RESOLVED", resolution: "Se entregó con la unidad de relevo", resolvedAt: expect.any(Date) },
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

describe("updateIncidentDetailsAction", () => {
  const createdAt = new Date("2026-12-01T15:00:00Z");
  const incident = { id: ID, status: "OPEN", category: "Retraso", priority: "MEDIUM" as const, createdAt, dueAt: null, rootCause: null, correctiveAction: null };
  const save = (fields: Record<string, string>) => updateIncidentDetailsAction("acme", idle, form({ incidentId: ID, ...fields }));
  beforeEach(() => db.incident.findFirst.mockResolvedValue(incident));

  it("guarda causa, medidas y una fecha límite cambiada (hora de Panamá), y lo audita", async () => {
    await expect(save({ rootCause: "Llanta vieja", correctiveAction: "Revisar semanal", dueAt: "2026-12-02T09:00" })).resolves.toMatchObject({ status: "success" });
    expect(db.incident.findFirst.mock.calls[0][0].where).toEqual({ id: ID, tenantId: "tenant-1" });
    expect(db.incident.updateMany).toHaveBeenCalledWith({
      where: { id: ID, tenantId: "tenant-1", status: "OPEN" },
      data: { rootCause: "Llanta vieja", correctiveAction: "Revisar semanal", dueAt: new Date("2026-12-02T14:00:00Z") },
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "incident.details.update" }), db);
  });

  it("si la fecha es la que ya salía de la prioridad, no la guarda", async () => {
    await save({ rootCause: "Llanta vieja", dueAt: "2026-12-04T10:00" });
    expect(db.incident.updateMany.mock.calls[0][0].data.dueAt).toBeNull();
  });

  it("corrige tipo y gravedad; la fecha límite que salía de la gravedad sigue calculándose", async () => {
    await expect(save({ category: "Accidente", priority: "CRITICAL", dueAt: "2026-12-04T10:00" })).resolves.toMatchObject({ status: "success" });
    expect(db.incident.updateMany.mock.calls[0][0].data).toMatchObject({ category: "Accidente", priority: "CRITICAL", dueAt: null });
  });

  it("un tipo fuera de la lista se rechaza", async () => {
    await expect(save({ category: "Inventado" })).resolves.toMatchObject({ status: "error", fieldErrors: { category: expect.any(String) } });
    expect(db.incident.updateMany).not.toHaveBeenCalled();
  });

  it("resuelta: corregir la gravedad deja escrita la fecha límite que tenía", async () => {
    db.incident.findFirst.mockResolvedValue({ ...incident, status: "RESOLVED" });
    await save({ priority: "LOW" });
    expect(db.incident.updateMany.mock.calls[0][0].data).toMatchObject({ priority: "LOW", dueAt: incidentDueAt(incident) });
  });

  it("rechaza una fecha límite anterior al reporte", async () => {
    await expect(save({ dueAt: "2026-11-30T09:00" })).resolves.toMatchObject({ status: "error", fieldErrors: { dueAt: expect.any(String) } });
    expect(db.incident.updateMany).not.toHaveBeenCalled();
  });

  it("resuelta: se anota la causa, pero la fecha límite no cambia", async () => {
    const dueAt = new Date("2026-12-02T14:00:00Z");
    db.incident.findFirst.mockResolvedValue({ ...incident, status: "RESOLVED", dueAt });
    await save({ rootCause: "Llanta vieja", dueAt: "2027-01-01T09:00" });
    expect(db.incident.updateMany.mock.calls[0][0].data.dueAt).toBe(dueAt);
  });

  it("de otra empresa: no existe", async () => {
    db.incident.findFirst.mockResolvedValue(null);
    await expect(save({ rootCause: "x" })).resolves.toMatchObject({ status: "error" });
    expect(db.incident.updateMany).not.toHaveBeenCalled();
  });
});

describe("plazo de una incidencia", () => {
  const createdAt = new Date("2026-12-01T00:00:00Z");
  const hoursLater = (hours: number) => new Date(createdAt.getTime() + hours * 3_600_000);

  it("sale de la prioridad: 4, 24, 72 y 168 horas", () => {
    const due = (priority: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW") => incidentDueAt({ priority, createdAt, dueAt: null });
    expect([due("CRITICAL"), due("HIGH"), due("MEDIUM"), due("LOW")]).toEqual([hoursLater(4), hoursLater(24), hoursLater(72), hoursLater(168)]);
  });

  it("vence al pasar la fecha, salvo que ya esté resuelta o cerrada", () => {
    const incident = { priority: "CRITICAL" as const, createdAt, dueAt: null, status: "OPEN" as const };
    expect(isIncidentOverdue(incident, hoursLater(3))).toBe(false);
    expect(isIncidentOverdue(incident, hoursLater(5))).toBe(true);
    expect(isIncidentOverdue({ ...incident, status: "RESOLVED" }, hoursLater(5))).toBe(false);
    expect(isIncidentOverdue({ ...incident, dueAt: hoursLater(10) }, hoursLater(5))).toBe(false);
  });

  it("la consulta de vencidas usa el mismo plazo", () => {
    const now = hoursLater(200);
    const where = overdueIncidentWhere(now);
    expect(where.status).toEqual({ notIn: ["RESOLVED", "CLOSED"] });
    expect(where.OR[0]).toEqual({ dueAt: { lt: now } });
    expect(where.OR).toContainEqual({ dueAt: null, priority: "LOW", createdAt: { lt: hoursLater(32) } });
  });
});
