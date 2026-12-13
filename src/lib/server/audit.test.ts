import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn();
vi.mock("@/lib/server/db", () => ({ getDb: () => ({ auditLog: { create } }) }));

import { audit } from "@/lib/server/audit";

/** SEG-12: la firma del receptor es un dato personal y pesado; la auditoría no guarda copia. */
beforeEach(() => create.mockReset());

describe("auditoría sin firmas", () => {
  it("no copia la imagen de la firma, tampoco anidada, y conserva el resto", async () => {
    const signatureSvg = "data:image/png;base64,AAAA";
    const at = new Date("2026-12-13T12:00:00.000Z");
    await audit({
      action: "proof.approve",
      entity: "ProofOfDelivery",
      before: { trip: { reference: "T-1", proof: { signatureSvg, receiverName: "Ana" } } },
      after: { id: "p1", receiverName: "Ana", signatureSvg, approvedAt: at, list: [{ signatureSvg }] },
    });
    const { data } = create.mock.calls[0][0];
    expect(JSON.stringify(data)).not.toContain("base64,AAAA");
    expect(data.before).toEqual({ trip: { reference: "T-1", proof: { receiverName: "Ana", signatureSvg: "[omitido]" } } });
    expect(data.after).toEqual({
      id: "p1",
      receiverName: "Ana",
      signatureSvg: "[omitido]",
      approvedAt: at.toISOString(),
      list: [{ signatureSvg: "[omitido]" }],
    });
  });
});
