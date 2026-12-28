import { beforeEach, describe, expect, it, vi } from "vitest";

const TENANT = "11111111-1111-4111-8111-111111111111";
const TRIP = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => {
  const tx = { document: { create: vi.fn() } };
  return {
    tx,
    db: { trip: { findFirst: vi.fn() }, $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)) },
    pipeline: vi.fn(),
    limit: vi.fn(),
    validate: vi.fn(),
    audit: vi.fn(),
  };
});

vi.mock("@/lib/server/auth", () => ({
  requireTenantPermission: vi.fn(async () => ({
    user: { id: "u1" },
    tenant: { id: TENANT, slug: "acme" },
    membership: { role: "OPERATIONS_MANAGER" },
  })),
}));
vi.mock("@/lib/server/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/server/plan-limits", async (original) => ({
  ...(await original<typeof import("@/lib/server/plan-limits")>()),
  assertWithinPlanLimit: mocks.limit,
}));
vi.mock("@/lib/server/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/server/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/server/file-pipeline", () => ({ processUploadThroughPipeline: mocks.pipeline }));
vi.mock("@/lib/server/storage", () => ({
  getStorageBucket: () => "bucket",
  validateUploadedFile: mocks.validate,
  UploadRejectedError: class extends Error {},
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { isOperationsPhotoKey } from "@/lib/domain/proof-evidence";
import { idleActionResult } from "@/lib/server/action-result";
import { PlanLimitError } from "@/lib/server/plan-limits";
import { uploadTripPhotoAction } from "@/lib/server/trip-photo-actions";

function upload(type = "image/jpeg", name = "albaran.jpg") {
  const data = new FormData();
  data.set("tripId", TRIP);
  data.set("photo", new File(["contenido"], name, { type }));
  return uploadTripPhotoAction("acme", idleActionResult, data);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.trip.findFirst.mockResolvedValue({ id: TRIP, reference: "ACME-TR-0001", customerAccountId: "c1", status: "CONFIRMED" });
  mocks.validate.mockResolvedValue({ filename: "albaran.jpg", buffer: Buffer.from("x"), mimeType: "image/jpeg" });
  mocks.pipeline.mockImplementation(async (input: { targetKey: string }) => ({
    fileAttachmentId: "f1",
    objectKey: input.targetKey,
    verdict: "CLEAN",
    sizeBytes: 1,
  }));
});

describe("uploadTripPhotoAction", () => {
  it("crea un documento interno, sin prueba de entrega, en el viaje de la empresa", async () => {
    expect((await upload()).status).toBe("success");
    expect(mocks.db.trip.findFirst.mock.calls[0]![0].where).toEqual({ id: TRIP, tenantId: TENANT });
    const data = mocks.tx.document.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ tenantId: TENANT, tripId: TRIP, customerAccountId: "c1", visibility: "INTERNAL", uploadedById: "u1" });
    expect(data.proofId).toBeUndefined();
    expect(isOperationsPhotoKey(data.objectKey)).toBe(true);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "trip.photo.upload", entityId: TRIP }), mocks.tx);
  });

  it("si queda en cuarentena no crea el documento todavía, pero lo audita", async () => {
    mocks.pipeline.mockResolvedValue({ fileAttachmentId: "f1", objectKey: null, verdict: "PENDING", sizeBytes: 1 });
    const result = await upload();
    expect(result).toMatchObject({ status: "success", message: expect.stringContaining("revisión de seguridad") });
    expect(mocks.tx.document.create).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalled();
  });

  it("con el plan lleno de documentos no guarda el archivo y lo dice", async () => {
    mocks.limit.mockRejectedValueOnce(new PlanLimitError({ resource: "documents", max: 50, used: 50, adding: 1, planName: "Starter" }));
    const result = await upload();
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("hasta 50 documentos") });
    expect(mocks.limit).toHaveBeenCalledWith(mocks.tx, { tenantId: TENANT, resource: "documents", adding: 1 });
    expect(mocks.pipeline).not.toHaveBeenCalled();
  });

  it("no recibe PDF", async () => {
    expect((await upload("application/pdf", "bl.pdf")).status).toBe("error");
    expect(mocks.pipeline).not.toHaveBeenCalled();
  });

  it("un viaje de otra empresa o cancelado no admite fotos", async () => {
    mocks.db.trip.findFirst.mockResolvedValueOnce(null);
    expect((await upload()).status).toBe("error");
    mocks.db.trip.findFirst.mockResolvedValueOnce({ id: TRIP, status: "CANCELLED" });
    expect((await upload()).status).toBe("error");
    expect(mocks.pipeline).not.toHaveBeenCalled();
  });

  it("la clave de una evidencia del conductor no pasa por foto de operaciones, ni con una empresa llamada «operations»", () => {
    expect(isOperationsPhotoKey("tenants/operations/trips/T-1/evidence/1-a.jpg")).toBe(false);
    expect(isOperationsPhotoKey("tenants/acme/trips/T-1/operations/1-a.jpg")).toBe(true);
  });
});
