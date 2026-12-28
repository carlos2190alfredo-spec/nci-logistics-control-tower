import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { actAs, createMember, type Member } from "./helpers/session";
import { createTestTenant, destroyTestTenant, destroyTestUsers, type TestTenant } from "./helpers/tenants";

/** El logotipo queda en la marca de su empresa, con su auditoría, y quitarlo no toca el de otra. */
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
// Sin almacenamiento real: aquí solo se comprueba lo que queda en la base.
vi.mock("@/lib/server/storage", async (original) => ({
  ...(await original<typeof import("@/lib/server/storage")>()),
  uploadBuffer: vi.fn(async () => undefined),
}));

import sharp from "sharp";
import { idleActionResult } from "@/lib/server/action-result";
import { removeTenantLogoAction, uploadTenantLogoAction } from "@/lib/server/settings-actions";

const db = connectTestDb();
const users: string[] = [];
let a: TestTenant;
let b: TestTenant;
let owner: Member;

const branding = (tenantId: string) => db.tenantBranding.findUnique({ where: { tenantId } });

beforeAll(async () => {
  a = await createTestTenant(db);
  b = await createTestTenant(db);
  owner = await createMember(db, a.id, "TENANT_OWNER");
  users.push(owner.userId);
  await db.tenantBranding.create({ data: { tenantId: b.id, logoKey: "tenants/b/branding/logo.png", logoMime: "image/png" } });
});

afterAll(async () => {
  await destroyTestTenant(db, a.id);
  await destroyTestTenant(db, b.id);
  await destroyTestUsers(db, users);
  await db.$disconnect();
});

describe("logotipo de la empresa (BD real)", () => {
  it("se guarda, se quita y deja el de la otra empresa como estaba", async () => {
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#123456" } }).png().toBuffer();
    const data = new FormData();
    data.set("logo", new File([new Uint8Array(png)], "logo.png", { type: "image/png" }));
    actAs(owner);
    expect((await uploadTenantLogoAction(a.slug, idleActionResult, data)).status).toBe("success");
    expect(await branding(a.id)).toMatchObject({ logoMime: "image/png", logoKey: expect.stringContaining(`tenants/${a.slug}/branding/`) });
    expect((await branding(a.id))?.logoUpdatedAt).toBeInstanceOf(Date);

    actAs(owner);
    expect((await removeTenantLogoAction(a.slug, idleActionResult, new FormData())).status).toBe("success");
    expect(await branding(a.id)).toMatchObject({ logoKey: null, logoMime: null, logoUpdatedAt: null });
    expect((await branding(b.id))?.logoKey).toBe("tenants/b/branding/logo.png");
    const actions = await db.auditLog.findMany({ where: { tenantId: a.id, entity: "TenantBranding" }, select: { action: true } });
    expect(actions.map((row) => row.action).sort()).toEqual(["tenant.logo.remove", "tenant.logo.update"]);
  });
});
