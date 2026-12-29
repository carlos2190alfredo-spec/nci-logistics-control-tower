import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ userNotice: { create: vi.fn(), upsert: vi.fn() } }));
vi.mock("@/lib/server/db", () => ({ getDb: () => db }));

import { createUserNotice } from "@/lib/server/user-notices";

const base = { tenantId: "t-1", userId: "u-1", kind: "evidence_rejected", title: "VJ-1: evidencia rechazada" };

beforeEach(() => vi.clearAllMocks());

describe("createUserNotice", () => {
  it("crea el aviso y descarta un enlace que no sea interno", async () => {
    await createUserNotice({ ...base, href: "https://ejemplo.test/x" });
    expect(db.userNotice.create).toHaveBeenCalledWith({ data: { ...base, body: null, href: null } });
  });

  it("con clave de repetición actualiza el mismo aviso y lo deja sin leer, separado por empresa", async () => {
    await createUserNotice({ ...base, href: "/t/acme/driver", dedupeKey: "evidence-rejected:p-1" });
    const call = db.userNotice.upsert.mock.calls[0]![0];
    expect(call.where).toEqual({ userId_dedupeKey: { userId: "u-1", dedupeKey: "t-1:evidence-rejected:p-1" } });
    expect(call.create).toMatchObject({ tenantId: "t-1", href: "/t/acme/driver" });
    expect(call.update).toMatchObject({ readAt: null });
  });

  it("escribe en la transacción que se le pasa", async () => {
    const tx = { userNotice: { create: vi.fn(), upsert: vi.fn() } };
    await createUserNotice(base, tx as never);
    expect(tx.userNotice.create).toHaveBeenCalledTimes(1);
    expect(db.userNotice.create).not.toHaveBeenCalled();
  });
});
