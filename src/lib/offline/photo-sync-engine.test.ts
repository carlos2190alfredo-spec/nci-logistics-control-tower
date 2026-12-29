import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updatePhoto = vi.fn(async () => undefined);
const listPendingPhotos = vi.fn();

vi.mock("@/lib/offline/photo-store", () => ({
  listPendingPhotos: (...args: unknown[]) => listPendingPhotos(...args),
  listPhotosForOwner: vi.fn(async () => []),
  updatePhoto: (...args: unknown[]) => updatePhoto(...(args as [])),
  removePhoto: vi.fn(async () => undefined),
}));

import { runPhotoSyncCycle } from "./photo-sync-engine";

const owner = { userId: "u1", tenantId: "t1", driverId: "d1", tenantSlug: "acme" };
const photo = {
  localPhotoId: "p1",
  idempotencyKey: "k1",
  tripId: "trip-1",
  filename: "foto.jpg",
  blob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
  attempts: 0,
  status: "READY_TO_UPLOAD",
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("runPhotoSyncCycle — rechazo del servidor (ADR-054)", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { onLine: true });
    updatePhoto.mockClear();
    listPendingPhotos.mockReset().mockResolvedValueOnce([photo]).mockResolvedValue([]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("un 400 UPLOAD_REJECTED marca la foto FAILED con el motivo y no se reintenta", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(400, { error: "UPLOAD_REJECTED", message: "La imagen está dañada o no se pudo leer." })));
    const listener = vi.fn();

    await runPhotoSyncCycle(owner as never, listener);

    expect(updatePhoto).toHaveBeenCalledWith("p1", { status: "FAILED", errorDetail: "La imagen está dañada o no se pudo leer." });
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ type: "upload_failed", retriable: false, error: "La imagen está dañada o no se pudo leer." }),
    );
  });

  it("otros 400 (p. ej. INVALID_PAYLOAD) y los 500 siguen siendo reintentables", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(400, { error: "INVALID_PAYLOAD", message: "Falta tripId" })));
    const listener = vi.fn();

    await runPhotoSyncCycle(owner as never, listener);

    expect(updatePhoto).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "READY_TO_UPLOAD" }));
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ type: "upload_failed", retriable: true }));
  });
});

describe("runPhotoSyncCycle — reintentos de la foto (COD-05)", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { onLine: true });
    updatePhoto.mockClear();
    listPendingPhotos.mockReset().mockResolvedValueOnce([photo]).mockResolvedValue([]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("«DUPLICATE» sin adjunto NO se da por subida: la foto queda para reintentar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { receipt: "DUPLICATE", fileStatus: "FAILED" })));
    const listener = vi.fn();
    await runPhotoSyncCycle(owner as never, listener);
    expect(updatePhoto).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "READY_TO_UPLOAD" }));
    expect(updatePhoto).not.toHaveBeenCalledWith("p1", expect.objectContaining({ status: "UPLOADED_QUARANTINE" }));
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ type: "upload_failed", retriable: true }));
  });

  it("un 500 del servidor no gasta un intento", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, { error: "UPLOAD_FAILED" })));
    await runPhotoSyncCycle(owner as never);
    expect(updatePhoto).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "READY_TO_UPLOAD", attempts: 0 }));
  });

  it("un fallo de red tampoco gasta un intento", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Failed to fetch"); }));
    await runPhotoSyncCycle(owner as never);
    expect(updatePhoto).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "READY_TO_UPLOAD", attempts: 0 }));
  });

  it("«en proceso» sin adjunto (otra pestaña la está subiendo) se reintenta: no queda atascada en revisión", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { receipt: "PROCESSING", fileAttachmentId: null })));
    await runPhotoSyncCycle(owner as never);
    expect(updatePhoto).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "READY_TO_UPLOAD", attempts: 0 }));
    expect(updatePhoto).not.toHaveBeenCalledWith("p1", expect.objectContaining({ status: "UPLOADED_QUARANTINE" }));
  });

  it("con adjunto confirmado y disponible sí queda lista", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { receipt: "ACCEPTED", fileAttachmentId: "f1", fileStatus: "AVAILABLE" })));
    await runPhotoSyncCycle(owner as never);
    expect(updatePhoto).toHaveBeenCalledWith("p1", expect.objectContaining({ status: "AVAILABLE", fileAttachmentId: "f1" }));
  });
});
