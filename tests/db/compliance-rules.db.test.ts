import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, type TestTenant } from "./helpers/tenants";

/** Reglas de documentos (ADR-086): cada empresa ve sus faltantes y solo cambia sus reglas. */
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
import {
  createComplianceRuleAction,
  setComplianceRuleActiveAction,
  updateComplianceRuleAction,
} from "@/lib/server/compliance-rule-actions";
import { getMissingDocuments } from "@/lib/server/compliance-rules-data";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;

type Action = (slug: string, previous: ActionResult, data: FormData) => Promise<ActionResult>;
async function run(action: Action, fields: Record<string, string>) {
  actAs(owner);
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return action(a.slug, idleActionResult, data);
}
const fields = { name: "ZZ licencia", entityType: "CONDUCTOR", documentType: "Licencia", severity: "ALTA" };

beforeAll(async () => {
  a = await createTestTenant(db, { planCode: "ENTERPRISE" });
  b = await createTestTenant(db, { planCode: "ENTERPRISE" });
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  await db.driver.create({ data: { tenantId: a.id, code: "DR-1", name: "Uno", license: "L" } });
  await db.driver.create({ data: { tenantId: a.id, code: "DR-BAJA", name: "Baja", license: "L", status: "INACTIVE" } });
  await db.driver.create({ data: { tenantId: b.id, code: "DR-B", name: "Otro", license: "L" } });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("reglas de documentos (BD real)", () => {
  it("lista lo que falta en las unidades activas y deja de hacerlo al verificar el documento", async () => {
    expect((await run(createComplianceRuleAction, fields)).status).toBe("success");
    expect((await getMissingDocuments(a.id)).map((m) => m.unit.code)).toEqual(["DR-1"]);
    expect(await getMissingDocuments(b.id)).toEqual([]);

    await db.complianceDocument.create({
      data: { tenantId: a.id, entityType: "CONDUCTOR", entityId: "dr-1", documentType: "licencia", name: "ZZ", status: "VIGENTE" },
    });
    expect(await getMissingDocuments(a.id)).toEqual([]);
  });

  it("no edita ni desactiva la regla de otra empresa; la propia sube de versión", async () => {
    const foreign = await db.complianceRule.create({
      data: { tenantId: b.id, name: "ZZ ajena", entityType: "CONDUCTOR", documentType: "Seguro" },
    });
    expect((await run(updateComplianceRuleAction, { ...fields, ruleId: foreign.id })).status).toBe("error");
    expect((await run(setComplianceRuleActiveAction, { ruleId: foreign.id, active: "false" })).status).toBe("error");
    expect(await db.complianceRule.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ name: "ZZ ajena", active: true });

    const own = await db.complianceRule.findFirstOrThrow({ where: { tenantId: a.id, name: "ZZ licencia" } });
    expect((await run(updateComplianceRuleAction, { ...fields, ruleId: own.id, blocks: "on" })).status).toBe("success");
    expect((await run(setComplianceRuleActiveAction, { ruleId: own.id, active: "false" })).status).toBe("success");
    expect(await db.complianceRule.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({ blocks: true, active: false, version: 2 });
  });
});
