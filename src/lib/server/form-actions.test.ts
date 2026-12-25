import { beforeEach, describe, expect, it, vi } from "vitest";

// Formularios de dinero y contenedores (ADR-065): qué se guarda y qué se le dice a la persona.
const db = {
  trip: { findFirst: vi.fn() },
  tripFinancialEntry: { create: vi.fn() },
  container: { findFirst: vi.fn(), create: vi.fn() },
  containerCharge: { create: vi.fn() },
  $transaction: vi.fn((run: (client: unknown) => unknown): unknown => run(db)),
};

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/server/modules", () => ({ requireModuleEnabled: vi.fn() }));
vi.mock("@/lib/server/auth", () => {
  const session = async () => ({ user: { id: "user-1" }, tenant: { id: "tenant-1" }, membership: { role: "TENANT_OWNER" } });
  return { requireTenantRole: vi.fn(session), requireTenantPermission: vi.fn(session) };
});

import { addContainerChargeAction, createContainerAction } from "@/lib/server/container-actions";
import { addFinancialEntryAction } from "@/lib/server/finance-actions";

const idle = { status: "idle" } as const;
const ID = "11111111-1111-4111-8111-111111111111";
function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.trip.findFirst.mockResolvedValue({ id: ID });
  db.container.findFirst.mockResolvedValue({ id: ID, freeDays: 3, demurrageFreeDays: null, detentionFreeDays: null });
  db.tripFinancialEntry.create.mockResolvedValue({ id: "entry-1" });
  db.containerCharge.create.mockResolvedValue({ id: "charge-1" });
});

describe("casilla «Facturable al cliente»", () => {
  const entry = { tripId: ID, kind: "COSTO", category: "PEAJE", amount: "10.50" };
  const charge = { containerId: ID, type: "ESPERA" };

  it.each([
    ["marcada", { billable: "on" }, true],
    ["desmarcada (no llega en el formulario)", {}, false],
  ])("línea financiera con la casilla %s", async (_case, extra, billable) => {
    await expect(addFinancialEntryAction("acme", idle, form({ ...entry, ...extra }))).resolves.toMatchObject({ status: "success" });
    expect(db.tripFinancialEntry.create.mock.calls[0][0].data.billable).toBe(billable);
  });

  it.each([
    ["marcada", { billable: "on" }, true],
    ["desmarcada (no llega en el formulario)", {}, false],
  ])("cargo de contenedor con la casilla %s", async (_case, extra, billable) => {
    await expect(addContainerChargeAction("acme", idle, form({ ...charge, ...extra }))).resolves.toMatchObject({ status: "success" });
    expect(db.containerCharge.create.mock.calls[0][0].data.billable).toBe(billable);
  });
});

describe("errores que se dicen junto al campo", () => {
  it("un monto inválido no guarda nada", async () => {
    const result = await addFinancialEntryAction("acme", idle, form({ tripId: ID, kind: "COSTO", category: "PEAJE", amount: "abc" }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { amount: expect.any(String) } });
    expect(db.tripFinancialEntry.create).not.toHaveBeenCalled();
  });

  it("una referencia de contenedor repetida no es un error del servidor", async () => {
    db.container.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002", meta: { target: ["tenant_id", "reference"] } }));
    const result = await createContainerAction("acme", idle, form({ reference: "CT-1", operationType: "IMPORTACION" }));
    expect(result).toMatchObject({ status: "error", fieldErrors: { reference: "Ya existe un contenedor con esa referencia." } });
  });
});
