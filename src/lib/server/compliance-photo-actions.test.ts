import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";
const DOC = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => {
  const tx = { complianceDocument: { updateMany: vi.fn() } };
  return {
    tx,
    db: { complianceDocument: { findFirst: vi.fn() }, $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)) },
    pipeline: vi.fn(),
    validate: vi.fn(),
    audit: vi.fn(),
  };
});

vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: vi.fn(async () => ({
    user: { id: "u1" },
    tenant: { id: TENANT, slug: "acme" },
    membership: { role: "SAFETY_MANAGER" },
  })),
}));
vi.mock("@/lib/server/modules", () => ({ requireModuleEnabled: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/server/file-pipeline", () => ({ processUploadThroughPipeline: mocks.pipeline }));
vi.mock("@/lib/server/storage", () => ({ validateUploadedFile: mocks.validate, UploadRejectedError: class extends Error {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { idleActionResult } from "@/lib/server/action-result";
import { uploadCompliancePhotoAction } from "@/lib/server/compliance-actions";

function upload(type = "image/jpeg", name = "poliza.jpg") {
  const data = new FormData();
  data.set("documentId", DOC);
  data.set("photo", new File(["contenido"], name, { type }));
  return uploadCompliancePhotoAction("acme", idleActionResult, data);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.complianceDocument.findFirst.mockResolvedValue({ id: DOC, status: "PENDIENTE", fileAttachmentId: null });
  mocks.tx.complianceDocument.updateMany.mockResolvedValue({ count: 1 });
  mocks.validate.mockResolvedValue({ filename: "poliza.jpg", buffer: Buffer.from("x"), mimeType: "image/jpeg" });
  mocks.pipeline.mockResolvedValue({ fileAttachmentId: "f1", objectKey: "k", verdict: "CLEAN", sizeBytes: 1 });
});

describe("uploadCompliancePhotoAction", () => {
  it("liga la foto al documento de la empresa y lo audita en la misma transacción", async () => {
    expect((await upload()).status).toBe("success");
    expect(mocks.db.complianceDocument.findFirst.mock.calls[0]![0].where).toEqual({ id: DOC, tenantId: TENANT });
    expect(mocks.pipeline.mock.calls[0]![0].targetKey).toMatch(`tenants/acme/compliance/${DOC}/`);
    const call = mocks.tx.complianceDocument.updateMany.mock.calls[0]![0];
    expect(call.where).toMatchObject({ id: DOC, tenantId: TENANT });
    expect(call.data).toEqual({ fileAttachmentId: "f1" });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "compliance.document.photo", entityId: DOC }), mocks.tx);
  });

  it("un documento verificado vuelve a Pendiente", async () => {
    mocks.db.complianceDocument.findFirst.mockResolvedValue({ id: DOC, status: "VIGENTE", fileAttachmentId: "f0" });
    expect((await upload()).status).toBe("success");
    expect(mocks.tx.complianceDocument.updateMany.mock.calls[0]![0].data).toMatchObject({ status: "PENDIENTE", verifiedById: null, verifiedAt: null });
  });

  it("uno suspendido conserva su estado", async () => {
    mocks.db.complianceDocument.findFirst.mockResolvedValue({ id: DOC, status: "SUSPENDIDO", fileAttachmentId: null });
    await upload();
    expect(mocks.tx.complianceDocument.updateMany.mock.calls[0]![0].data).toEqual({ fileAttachmentId: "f1" });
  });

  it("no admite PDF, ni documentos de otra empresa, ni reemplazados", async () => {
    expect((await upload("application/pdf", "poliza.pdf")).status).toBe("error");
    mocks.db.complianceDocument.findFirst.mockResolvedValueOnce(null);
    expect((await upload()).status).toBe("error");
    mocks.db.complianceDocument.findFirst.mockResolvedValueOnce({ id: DOC, status: "REEMPLAZADO", fileAttachmentId: null });
    expect((await upload()).status).toBe("error");
    expect(mocks.pipeline).not.toHaveBeenCalled();
  });
});
