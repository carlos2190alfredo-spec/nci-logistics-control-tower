import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, type TestTenant } from "./helpers/tenants";

/** Un documento de cumplimiento solo se registra contra una unidad que existe en la flota de la empresa. */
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

import { idleActionResult } from "@/lib/server/action-result";
import { createComplianceDocumentAction, updateComplianceDocumentAction } from "@/lib/server/compliance-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;

async function register(entityType: string, entityId: string, name: string) {
  actAs(owner);
  const data = new FormData();
  for (const [key, value] of Object.entries({ entityType, entityId, name, documentType: "Licencia" })) data.set(key, value);
  return (await createComplianceDocumentAction(a.slug, idleActionResult, data)) as { status: string; fieldErrors?: Record<string, string> };
}
const stored = (name: string) => db.complianceDocument.findFirst({ where: { tenantId: a.id, name } });

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  await db.driver.create({ data: { tenantId: a.id, code: "DR-1", name: "Uno", license: "L" } });
  await db.vehicle.create({ data: { tenantId: a.id, code: "VH-1", plate: `AB-${a.id.slice(0, 6)}`, type: "CAMION" } });
  await db.driver.create({ data: { tenantId: b.id, code: "DR-AJENO", name: "Otro", license: "L" } });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("entidad de un documento de cumplimiento (BD real)", () => {
  it("guarda el código o la placa tal como están en la flota", async () => {
    expect((await register("CONDUCTOR", "dr-1", "ZZ conductor")).status).toBe("success");
    expect((await register("VEHICULO", `ab-${a.id.slice(0, 6)}`, "ZZ placa")).status).toBe("success");
    expect((await stored("ZZ conductor"))?.entityId).toBe("DR-1");
    expect((await stored("ZZ placa"))?.entityId).toBe(`AB-${a.id.slice(0, 6)}`);
  });

  it("rechaza un código que no existe, el de otra empresa y un comodín", async () => {
    for (const [code, name] of [["DR-9", "ZZ no existe"], ["DR-AJENO", "ZZ ajeno"], ["DR-%", "ZZ comodín"]] as const) {
      expect(await register("CONDUCTOR", code, name)).toMatchObject({ status: "error", fieldErrors: { entityId: expect.any(String) } });
      expect(await stored(name)).toBeNull();
    }
    expect((await register("EQUIPO", "EQ-9", "ZZ equipo")).status).toBe("error");
  });

  it("los demás tipos siguen siendo texto libre", async () => {
    expect((await register("TERMINAL", "MIT", "ZZ terminal")).status).toBe("success");
  });
});

describe("editar un documento que bloquea (BD real)", () => {
  async function edit(documentId: string, extra: Record<string, string>) {
    actAs(owner);
    const data = new FormData();
    const base = { documentId, entityType: "CONDUCTOR", entityId: "DR-1", documentType: "Licencia", name: "ZZ vencida", expiresAt: "2026-01-15", blocksDispatch: "on" };
    for (const [key, value] of Object.entries({ ...base, ...extra })) if (value !== "") data.set(key, value);
    return (await updateComplianceDocumentAction(a.slug, idleActionResult, data)) as { status: string; message?: string };
  }

  it("no deja soltar el bloqueo, pero sí corregir lo demás", async () => {
    const doc = await db.complianceDocument.create({
      data: {
        tenantId: a.id, entityType: "CONDUCTOR", entityId: "DR-1", documentType: "Licencia", name: "ZZ vencida",
        status: "PENDIENTE", blocksDispatch: true, expiresAt: new Date("2026-01-15T00:00:00Z"),
      },
    });
    const releases: Record<string, string>[] = [{ expiresAt: "2030-01-01" }, { blocksDispatch: "" }, { entityType: "TERMINAL", entityId: "MIT" }];
    for (const release of releases) {
      expect(await edit(doc.id, release)).toMatchObject({ status: "error", message: expect.stringContaining("bloqueando") });
    }
    expect((await edit(doc.id, { number: "LC-9" })).status).toBe("success");
    const saved = await db.complianceDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(saved).toMatchObject({ number: "LC-9", blocksDispatch: true, entityId: "DR-1" });
    expect(saved.expiresAt?.toISOString()).toBe("2026-01-15T00:00:00.000Z");
  });
});
