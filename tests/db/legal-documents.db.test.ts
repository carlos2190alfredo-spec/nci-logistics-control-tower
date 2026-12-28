import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connectTestDb } from "./helpers/db";
import { currentSession, markIdentityVerified } from "./helpers/session";
import { createTestUser, destroyTestUsers } from "./helpers/tenants";

/** Publicar textos legales con la guardia real y la base real. Borra al final las versiones que crea. */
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
import { publishLegalDocumentAction } from "@/lib/server/legal-actions";
import { getLegalDocument } from "@/lib/server/legal-data";

const db = connectTestDb();
let userId: string;

const publish = (body: string) => {
  const data = new FormData();
  data.set("kind", "TERMS");
  data.set("body", body);
  return publishLegalDocumentAction(idleActionResult, data);
};

beforeAll(async () => {
  const user = await createTestUser(db, "platform");
  userId = user.id;
  await db.user.update({ where: { id: user.id }, data: { platformRole: "PLATFORM_SUPER_ADMIN" } });
  await db.userMfaSecret.create({ data: { userId: user.id, encryptedSecret: "x", iv: "x", authTag: "x", verified: true } });
  const token = randomBytes(24).toString("base64url");
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3_600_000),
      authLevel: "MFA_VERIFIED",
    },
  });
  await markIdentityVerified(db, user.id, session.id);
  currentSession.token = token;
});

afterAll(async () => {
  await db.legalDocument.deleteMany({ where: { publishedById: userId } });
  await db.auditLog.deleteMany({ where: { actorId: userId } });
  await destroyTestUsers(db, [userId]);
  await db.$disconnect();
});

describe("textos legales (BD real)", () => {
  it("cada publicación es una fila nueva y la página lee la última", async () => {
    const start = (await getLegalDocument("TERMS"))?.version ?? 0;
    const first = `zz-db ${randomBytes(4).toString("hex")}`;
    expect((await publish(first)).status).toBe("success");
    expect((await publish(`${first} corregido`)).status).toBe("success");
    expect((await publish(`${first} corregido`)).status).toBe("success");
    expect(await getLegalDocument("TERMS")).toMatchObject({ version: start + 2, body: `${first} corregido` });
    expect(await db.legalDocument.count({ where: { publishedById: userId } })).toBe(2);
    expect(await db.auditLog.count({ where: { actorId: userId, action: "platform.legal.publish" } })).toBe(2);
  });
});
