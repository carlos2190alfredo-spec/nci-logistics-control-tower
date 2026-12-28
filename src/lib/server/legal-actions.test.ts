import { beforeEach, describe, expect, it, vi } from "vitest";

/** Publicar textos legales: versión nueva cada vez, auditada y solo tras confirmar la identidad. */
const { tx, db, audit, identity } = vi.hoisted(() => ({
  tx: { legalDocument: { findFirst: vi.fn(), create: vi.fn() } },
  db: { $transaction: vi.fn() },
  audit: vi.fn(),
  identity: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));
vi.mock("@/lib/server/audit", () => ({ audit }));
vi.mock("@/lib/server/recent-identity", () => ({ requireRecentIdentity: identity }));
vi.mock("@/lib/server/auth", () => ({
  requirePlatformRole: async () => ({ id: "owner-1", platformRole: "PLATFORM_SUPER_ADMIN" }),
}));

import { publishLegalDocumentAction } from "@/lib/server/legal-actions";

const publish = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return publishLegalDocumentAction({ status: "idle" }, data);
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (run: (client: typeof tx) => unknown) => run(tx));
  identity.mockResolvedValue(null);
  tx.legalDocument.findFirst.mockResolvedValue({ version: 2, body: "Texto anterior" });
  tx.legalDocument.create.mockImplementation(async ({ data }: { data: { version: number } }) => ({ id: "doc-3", ...data }));
});

describe("publishLegalDocumentAction", () => {
  it("crea la versión siguiente, firmada por quien publica y auditada dentro, sin copiar el texto", async () => {
    await expect(publish({ kind: "PRIVACY", body: "  Uno\r\n\r\nDos  ", publishedById: "otro" })).resolves.toMatchObject({
      status: "success",
      message: "Política de privacidad: versión 3 publicada.",
    });
    expect(tx.legalDocument.create).toHaveBeenCalledWith({
      data: { kind: "PRIVACY", body: "Uno\n\nDos", version: 3, publishedById: "owner-1" },
    });
    expect(audit).toHaveBeenCalledWith(
      {
        actorId: "owner-1",
        actorRole: "PLATFORM_SUPER_ADMIN",
        action: "platform.legal.publish",
        entity: "LegalDocument",
        entityId: "doc-3",
        before: { kind: "PRIVACY", version: 2 },
        after: { kind: "PRIVACY", version: 3, length: 8 },
      },
      tx,
    );
  });

  it("la primera publicación es la versión 1", async () => {
    tx.legalDocument.findFirst.mockResolvedValue(null);
    await publish({ kind: "TERMS", body: "Primero" });
    expect(tx.legalDocument.create.mock.calls[0][0].data.version).toBe(1);
  });

  it("el mismo texto no crea otra versión", async () => {
    await expect(publish({ kind: "PRIVACY", body: "Texto anterior" })).resolves.toMatchObject({ status: "success" });
    expect(tx.legalDocument.create).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("sin identidad reciente no se toca nada", async () => {
    identity.mockResolvedValue({ status: "error", message: "confirme que es usted" });
    await expect(publish({ kind: "PRIVACY", body: "Nuevo" })).resolves.toMatchObject({ status: "error" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: "PRIVACY", body: "   " }],
    [{ kind: "OTRO", body: "Texto" }],
    [{ kind: "PRIVACY", body: "a".repeat(100_001) }],
  ])("rechaza lo que no se puede publicar", async (fields) => {
    await expect(publish(fields)).resolves.toMatchObject({ status: "error" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("dos publicaciones a la vez: la segunda pide recargar", async () => {
    tx.legalDocument.create.mockRejectedValue(Object.assign(new Error("Unique"), { code: "P2002", meta: { target: ["kind", "version"] } }));
    await expect(publish({ kind: "PRIVACY", body: "Nuevo" })).resolves.toMatchObject({
      status: "error",
      message: expect.stringContaining("Recargue"),
    });
    expect(audit).not.toHaveBeenCalled();
  });
});
