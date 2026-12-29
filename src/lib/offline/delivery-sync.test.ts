import { describe, expect, it, vi } from "vitest";
import {
  DELIVERY_SAVED_OFFLINE_MESSAGE,
  DELIVERY_SENT_MESSAGE,
  PHOTO_CHECK_WAIT_MS,
  registerDelivery,
  requeueDelivery,
  sendDelivery,
  syncDeliveries,
  type DeliveryDeps,
  type DeliveryPhoto,
} from "./delivery-sync";
import {
  DELIVERY_TTL_MS,
  MAX_QUEUED_DELIVERIES,
  countUnsentDeliveries,
  expireDeliveries,
  forgetOtherUsersDeliveries,
  listDeliveries,
  memoryBackend,
  removeDeliveriesMatching,
  type DeliveryBackend,
} from "./delivery-store";

const OWNER = "u1::t1::d1";
const SIGNATURE = "data:image/png;base64,AAAA";
const NOW = 1_800_000_000_000;

type Sent = { url: string; fields: Record<string, string>; file: string | null };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function setup(overrides: Partial<DeliveryDeps> = {}, photos: DeliveryPhoto[] = []) {
  const state = { online: true, now: NOW, unsentSteps: false, photos, responses: [] as Array<Response | Error>, sent: [] as Sent[] };
  const removed: string[] = [];
  const deps: DeliveryDeps = {
    backend: memoryBackend(),
    listTripPhotos: async () => state.photos,
    removePhoto: async (id) => void removed.push(id),
    hasUnsentSteps: async () => state.unsentSteps,
    fetch: async (url, init) => {
      const form = init.body as FormData;
      const file = form.get("evidenceFile");
      state.sent.push({
        url,
        fields: Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string")) as Record<string, string>,
        file: file instanceof File ? file.name : null,
      });
      const next = state.responses.shift() ?? json(200, { status: "ACCEPTED" });
      if (next instanceof Error) throw next;
      return next;
    },
    hasInk: async () => true,
    online: () => state.online,
    now: () => state.now,
    ...overrides,
  };
  return { deps, state, removed };
}

const photo = (patch: Partial<DeliveryPhoto> = {}): DeliveryPhoto => ({
  localPhotoId: "p1",
  status: "AVAILABLE",
  attempts: 0,
  createdAt: NOW - 1_000,
  mimeType: "image/jpeg",
  fileAttachmentId: "file-1",
  ...patch,
});

function form(values: Record<string, string | Blob> = {}) {
  const data = new FormData();
  data.set("receiverName", "Ana Pérez");
  data.set("observation", "sin novedad");
  data.set("signatureData", SIGNATURE);
  data.set("evidenceFile", new File(["%PDF-1.4 entrega"], "guia.pdf", { type: "application/pdf" }));
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const capture = (data = form(), tripId = "trip-1") => ({
  ownerKey: OWNER,
  tenantSlug: "acme",
  tripId,
  tripReference: `TR-${tripId}`,
  formData: data,
  rejectedFileIds: [] as string[],
});

const only = async (backend: DeliveryBackend) => (await listDeliveries(OWNER, backend))[0];

describe("guardar la entrega (ADR-093)", () => {
  it("sin señal queda en el teléfono y no se envía nada", async () => {
    const { deps, state } = setup();
    state.online = false;
    const { result, sent } = await registerDelivery(capture(), deps);
    expect(result).toEqual({ status: "success", message: DELIVERY_SAVED_OFFLINE_MESSAGE });
    expect(sent).toBe(false);
    expect(state.sent).toHaveLength(0);
    expect(await only(deps.backend)).toMatchObject({ status: "PENDING", expiresAt: NOW + DELIVERY_TTL_MS, data: { receiverName: "Ana Pérez" } });
    expect((await only(deps.backend)).data?.file?.filename).toBe("guia.pdf");
  });

  it.each<[string, Record<string, string | Blob>, Partial<DeliveryDeps>, string]>([
    ["sin receptor", { receiverName: " " }, {}, "nombre de quien recibe"],
    ["con una sola letra", { receiverName: "A" }, {}, "nombre completo"],
    ["sin firma", { signatureData: "" }, {}, "debe firmar"],
    ["con el recuadro en blanco", {}, { hasInk: async () => false }, "debe firmar"],
    ["sin foto ni archivo", { evidenceFile: new File([], "") }, {}, "Adjunte una fotografía"],
    ["con un tipo no permitido", { evidenceFile: new File(["x"], "a.gif", { type: "image/gif" }) }, {}, "JPG, PNG, WEBP"],
    ["con un archivo de más de 3 MB", { evidenceFile: new File([new Uint8Array(3 * 1024 * 1024 + 1)], "a.pdf", { type: "application/pdf" }) }, {}, "más de 3 MB"],
  ])("%s no se guarda", async (_case, values, overrides, message) => {
    const { deps } = setup(overrides);
    const { result } = await registerDelivery(capture(form(values)), deps);
    expect(result.status).toBe("error");
    expect(result.status === "error" && result.message).toContain(message);
    expect(await listDeliveries(OWNER, deps.backend)).toEqual([]);
  });

  it("una foto rechazada por operaciones o que falló al subir no vale como evidencia", async () => {
    for (const unusable of [photo({ status: "FAILED" }), photo({ status: "CONFLICT" }), photo({ fileAttachmentId: "rechazada" })]) {
      const { deps } = setup({}, [unusable]);
      const { result } = await registerDelivery({ ...capture(form({ evidenceFile: new File([], "") })), rejectedFileIds: ["rechazada"] }, deps);
      expect(result.status).toBe("error");
    }
  });

  it("dos pestañas no guardan dos entregas del mismo viaje", async () => {
    const { deps, state } = setup();
    state.online = false;
    const results = await Promise.all([registerDelivery(capture(), deps), registerDelivery(capture(), deps)]);
    expect(results.map((r) => r.result.status).sort()).toEqual(["error", "success"]);
    expect(await listDeliveries(OWNER, deps.backend)).toHaveLength(1);
  });

  it("hay un tope de entregas sin enviar", async () => {
    const { deps, state } = setup();
    state.online = false;
    for (let i = 0; i < MAX_QUEUED_DELIVERIES; i++) await registerDelivery(capture(form(), `t${i}`), deps);
    const { result } = await registerDelivery(capture(form(), "otra"), deps);
    expect(result.status === "error" && result.message).toContain(String(MAX_QUEUED_DELIVERIES));
  });

  it("si el teléfono no tiene espacio lo dice; con señal la envía sin guardarla", async () => {
    const full: DeliveryBackend = {
      all: async () => [],
      change: async () => {
        throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
      },
    };
    const offline = setup({ backend: full });
    offline.state.online = false;
    const refused = await registerDelivery(capture(), offline.deps);
    expect(refused.result.status === "error" && refused.result.message).toContain("no tiene espacio");

    const connected = setup({ backend: full });
    const sent = await registerDelivery(capture(), connected.deps);
    expect(sent).toMatchObject({ sent: true, result: { status: "success", message: DELIVERY_SENT_MESSAGE } });
    expect(connected.state.sent).toHaveLength(1);
  });

  it("con señal primero empuja lo pendiente y luego envía; aceptada, no queda nada", async () => {
    const { deps, state, removed } = setup({}, [photo()]);
    const before = vi.fn(async () => undefined);
    const { sent } = await registerDelivery(capture(), deps, before);
    expect(sent).toBe(true);
    expect(before).toHaveBeenCalledOnce();
    expect(state.sent[0]).toMatchObject({
      url: "/api/t/acme/driver/delivery",
      file: "guia.pdf",
      fields: { tripId: "trip-1", receiverName: "Ana Pérez", availablePhotoIds: "file-1", capturedAt: String(NOW) },
    });
    expect(await listDeliveries(OWNER, deps.backend)).toEqual([]);
    expect(removed).toEqual(["p1"]);
  });

  it("un rechazo que se corrige en el formulario no deja nada guardado; uno del viaje sí", async () => {
    const fixable = setup();
    fixable.state.responses = [json(200, { status: "REJECTED", code: "FILE_REJECTED", message: "La imagen está dañada." })];
    const first = await registerDelivery(capture(), fixable.deps);
    expect(first.result).toEqual({ status: "error", message: "La imagen está dañada." });
    expect(await listDeliveries(OWNER, fixable.deps.backend)).toEqual([]);

    const gone = setup();
    gone.state.responses = [json(200, { status: "REJECTED", code: "NOT_ASSIGNED", message: "Este viaje no está asignado a usted." })];
    const second = await registerDelivery(capture(), gone.deps);
    expect(second.result.status === "error" && second.result.message).toContain("sigue guardado en este teléfono");
    expect(await only(gone.deps.backend)).toMatchObject({ status: "REJECTED", errorCode: "NOT_ASSIGNED", data: { signatureData: SIGNATURE } });
  });
});

describe("enviar al volver la señal", () => {
  async function saved(photos: DeliveryPhoto[] = []) {
    const context = setup({}, photos);
    context.state.online = false;
    await registerDelivery(capture(), context.deps);
    context.state.online = true;
    return context;
  }

  it("espera a que salgan los pasos del viaje", async () => {
    const { deps, state } = await saved();
    state.unsentSteps = true;
    expect(await syncDeliveries(OWNER, deps)).toEqual({ sent: 0, rejected: 0 });
    expect(state.sent).toHaveLength(0);
    state.unsentSteps = false;
    expect(await syncDeliveries(OWNER, deps)).toEqual({ sent: 1, rejected: 0 });
  });

  it("espera las fotos que se están subiendo y pregunta por las que fallaron", async () => {
    const { deps, state, removed } = await saved();
    state.photos = [photo({ status: "READY_TO_UPLOAD", fileAttachmentId: undefined })];
    expect((await sendDelivery(await only(deps.backend), deps)).kind).toBe("waiting");

    state.photos = [photo({ status: "FAILED", fileAttachmentId: undefined }), photo({ localPhotoId: "p2", fileAttachmentId: "file-2" })];
    await syncDeliveries(OWNER, deps);
    expect(await only(deps.backend)).toMatchObject({ errorCode: "PHOTOS_FAILED" });
    expect(state.sent).toHaveLength(0);

    await requeueDelivery(await only(deps.backend), { skipFailedPhotos: true }, deps.backend);
    expect(await syncDeliveries(OWNER, deps)).toEqual({ sent: 1, rejected: 0 });
    expect(state.sent[0].fields.availablePhotoIds).toBe("file-2");
    expect(removed).toEqual(["p1", "p2"]);
  });

  it("no espera para siempre a una foto en revisión si ya hay otra evidencia", async () => {
    const { deps, state } = await saved([photo({ status: "UPLOADED_QUARANTINE" })]);
    expect((await sendDelivery(await only(deps.backend), deps)).kind).toBe("waiting");
    state.now += PHOTO_CHECK_WAIT_MS;
    expect((await sendDelivery(await only(deps.backend), deps)).kind).toBe("sent");
  });

  it("envía quién la capturó; si la sesión es de otra persona la conserva", async () => {
    const { deps, state } = await saved();
    state.responses = [json(409, { error: "SESSION_MISMATCH", message: "La entrega la guardó otra persona." })];
    expect(await sendDelivery(await only(deps.backend), deps)).toMatchObject({ kind: "auth" });
    expect(state.sent[0].fields.capturedBy).toBe("u1");
    expect(await only(deps.backend)).toMatchObject({ status: "PENDING", errorCode: "SESSION_MISMATCH", data: { signatureData: SIGNATURE } });
  });

  it("un corte a mitad del envío la conserva y la repite con la misma clave", async () => {
    const { deps, state } = await saved();
    state.responses = [new Error("Failed to fetch"), json(200, { status: "DUPLICATE" })];
    await syncDeliveries(OWNER, deps);
    expect(await only(deps.backend)).toMatchObject({ status: "PENDING", attempts: 1, nextRetryAt: NOW + 15_000 });
    // Antes de la hora no insiste; al volver la señal sí.
    await syncDeliveries(OWNER, deps);
    expect(state.sent).toHaveLength(1);
    expect(await syncDeliveries(OWNER, deps, { force: true })).toEqual({ sent: 1, rejected: 0 });
    expect(state.sent[1].fields.idempotencyKey).toBe(state.sent[0].fields.idempotencyKey);
    expect(await listDeliveries(OWNER, deps.backend)).toEqual([]);
  });

  it.each([
    ["el servidor falla", json(500, { error: "SYNC_RETRYABLE" }), "retry"],
    ["está ocupado", json(429, { error: "RATE_LIMITED" }), "retry"],
    ["otra petición la procesa", json(200, { status: "BUSY", message: "Ya se está enviando." }), "retry"],
    ["la sesión caducó", json(401, { error: "AUTH_REQUIRED" }), "auth"],
    ["responde una página", new Response("<html>", { status: 200 }), "retry"],
  ])("si %s se conserva", async (_case, response, kind) => {
    const { deps, state } = await saved();
    state.responses = [response];
    expect((await sendDelivery(await only(deps.backend), deps)).kind).toBe(kind);
    expect(await only(deps.backend)).toMatchObject({ status: "PENDING", data: { receiverName: "Ana Pérez" } });
  });

  it("rechazada no se reintenta sola, no pierde lo capturado y se puede pedir otra vez", async () => {
    const { deps, state } = await saved();
    state.responses = [json(200, { status: "REJECTED", code: "TRIP_STATUS", message: "El viaje está cancelado." })];
    // La pasada lo cuenta: con un rechazo la pantalla también vuelve a pedir los viajes.
    expect(await syncDeliveries(OWNER, deps)).toEqual({ sent: 0, rejected: 1 });
    await syncDeliveries(OWNER, deps, { force: true });
    expect(state.sent).toHaveLength(1);
    expect(await only(deps.backend)).toMatchObject({ status: "REJECTED", message: "El viaje está cancelado.", data: { signatureData: SIGNATURE } });
    await requeueDelivery(await only(deps.backend), {}, deps.backend);
    expect(await syncDeliveries(OWNER, deps)).toEqual({ sent: 1, rejected: 0 });
  });
});

describe("privacidad de lo guardado", () => {
  async function stored() {
    const context = setup();
    context.state.online = false;
    await registerDelivery(capture(), context.deps);
    return context.deps.backend;
  }

  it("si entra otra persona se borran los datos y queda un aviso sin ellos", async () => {
    const backend = await stored();
    expect(await forgetOtherUsersDeliveries("u1", backend)).toBe(0);
    expect(await forgetOtherUsersDeliveries("u2", backend)).toBe(1);
    const [notice] = await listDeliveries(OWNER, backend);
    expect(notice).toMatchObject({ status: "REMOVED", tripReference: "TR-trip-1" });
    expect(JSON.stringify(notice)).not.toContain("Ana");
    expect(notice.data).toBeUndefined();
    expect(await countUnsentDeliveries("u1::t1", backend)).toBe(0);
  });

  it("a los 7 días la firma se borra y el aviso dura un tiempo más", async () => {
    const backend = await stored();
    await expireDeliveries(backend, NOW + DELIVERY_TTL_MS - 1);
    expect(await countUnsentDeliveries("u1::t1", backend)).toBe(1);
    await expireDeliveries(backend, NOW + DELIVERY_TTL_MS);
    expect(await listDeliveries(OWNER, backend)).toMatchObject([{ status: "EXPIRED" }]);
    expect((await listDeliveries(OWNER, backend))[0].data).toBeUndefined();
    await expireDeliveries(backend, NOW + DELIVERY_TTL_MS * 6);
    expect(await listDeliveries(OWNER, backend)).toEqual([]);
  });

  it("al cerrar sesión no queda nada", async () => {
    const backend = await stored();
    await removeDeliveriesMatching((key) => key.startsWith("u1::t1"), backend);
    expect(await backend.all()).toEqual([]);
  });
});
