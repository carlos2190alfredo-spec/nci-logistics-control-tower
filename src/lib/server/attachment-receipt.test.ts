import { describe, expect, it } from "vitest";
import { decideExistingReceipt, RECEIPT_STALE_MS } from "./attachment-receipt";

const now = new Date("2026-12-12T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("decideExistingReceipt (COD-05)", () => {
  it("un recibo completo con adjunto se repite tal cual", () => {
    expect(
      decideExistingReceipt(
        { status: "COMPLETE", fileAttachmentId: "f1", createdAt: ago(10) },
        now,
      ),
    ).toBe("REPLAY");
  });
  it("un recibo completo sin adjunto se reprocesa", () => {
    expect(
      decideExistingReceipt(
        { status: "COMPLETE", fileAttachmentId: null, createdAt: ago(10) },
        now,
      ),
    ).toBe("RETRY");
  });
  it("un fallo temporal se reprocesa: no es un duplicado", () => {
    expect(
      decideExistingReceipt(
        { status: "FAILED", fileAttachmentId: null, createdAt: ago(10) },
        now,
      ),
    ).toBe("RETRY");
  });
  it("en proceso reciente espera; atascado más de 5 minutos se reprocesa", () => {
    expect(
      decideExistingReceipt(
        {
          status: "PROCESSING",
          fileAttachmentId: null,
          createdAt: ago(RECEIPT_STALE_MS - 1000),
        },
        now,
      ),
    ).toBe("IN_PROGRESS");
    expect(
      decideExistingReceipt(
        {
          status: "PROCESSING",
          fileAttachmentId: null,
          createdAt: ago(RECEIPT_STALE_MS),
        },
        now,
      ),
    ).toBe("RETRY");
  });
  it("lo rechazado por antivirus o en revisión es definitivo", () => {
    expect(
      decideExistingReceipt(
        { status: "REJECTED", fileAttachmentId: "f1", createdAt: ago(10) },
        now,
      ),
    ).toBe("FINAL");
    expect(
      decideExistingReceipt(
        { status: "PENDING_SCAN", fileAttachmentId: "f1", createdAt: ago(10) },
        now,
      ),
    ).toBe("FINAL");
  });
});
