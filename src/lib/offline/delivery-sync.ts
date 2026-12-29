/**
 * Envío de las entregas guardadas en el teléfono (ADR-093). La entrega sale cuando ya salieron los pasos del viaje y
 * las fotos capturadas; el servidor responde una sola vez por clave, así que repetir el envío no la duplica. Las
 * dependencias entran por parámetro para probar la lógica sin navegador.
 */
import { MAX_UPLOAD_BYTES, formatMegabytes } from "@/components/offline/photo-compress";
import { SIGNATURE_MIN_INK_PIXELS, countInkPixels } from "@/lib/domain/signature-ink";
import { getPendingCommandsForOwner } from "@/lib/offline/db";
import {
  DELIVERY_TTL_MS,
  MAX_QUEUED_DELIVERIES,
  deliveryId,
  expireDeliveries,
  indexedDbBackend,
  listDeliveries,
  memoryBackend,
  ownerUserId,
  saveDelivery,
  updateDelivery,
  type DeliveryBackend,
  type StoredDelivery,
} from "@/lib/offline/delivery-store";
import { listPhotosForTrip, removePhoto, type OfflinePhoto } from "@/lib/offline/photo-store";
import { MAX_PHOTO_ATTEMPTS } from "@/lib/offline/photo-sync-engine";
import { isUnsentTransition } from "@/lib/offline/queue-order";
import { actionError, actionOk, type ActionResult } from "@/lib/server/action-result";

export type DeliveryPhoto = Pick<OfflinePhoto, "localPhotoId" | "status" | "attempts" | "createdAt" | "mimeType" | "fileAttachmentId">;

export type DeliveryDeps = {
  backend: DeliveryBackend;
  listTripPhotos(ownerKey: string, tripId: string): Promise<DeliveryPhoto[]>;
  removePhoto(localPhotoId: string): Promise<void>;
  /** ¿Quedan cambios de estado de este viaje sin enviar? La entrega espera por ellos. */
  hasUnsentSteps(ownerKey: string, tripId: string): Promise<boolean>;
  fetch(input: string, init: RequestInit): Promise<Response>;
  hasInk(dataUrl: string): Promise<boolean>;
  online(): boolean;
  now(): number;
};

export type SendResult =
  | { kind: "sent" }
  | { kind: "gone" }
  | { kind: "rejected"; code: string; message: string }
  | { kind: "waiting" | "retry" | "auth"; message: string };

/** Cuánto se espera a que el servidor revise las fotos antes de enviar con lo que ya está listo. */
export const PHOTO_CHECK_WAIT_MS = 10 * 60_000;
const BUSY_RETRY_MS = 20_000;
const SEND_TIMEOUT_MS = 2 * 60_000;
const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 5 * 60_000;
const FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
/** Rechazos que se corrigen en el mismo formulario: no dejan una entrega «rechazada» guardada. */
const FIXABLE = ["RECEIVER_NAME", "SIGNATURE", "FILE_REJECTED", "FILE_INFECTED", "NO_EVIDENCE"];

export const DELIVERY_SENT_MESSAGE = "Evidencia y firma enviadas. Operaciones la revisará.";
export const DELIVERY_SAVED_OFFLINE_MESSAGE =
  "Sin señal: la entrega quedó guardada en este teléfono y se enviará sola cuando vuelva la conexión.";
export const DELIVERY_SAVED_MESSAGE = "La entrega quedó guardada en este teléfono y se enviará sola.";
const NO_SPACE =
  "El teléfono no tiene espacio para guardar la entrega. Libere espacio (por ejemplo, borre fotos o videos) e intente de nuevo; sus datos siguen en el formulario.";
const NO_STORAGE = "Este teléfono no permite guardar la entrega sin señal. Sus datos siguen en el formulario; envíela cuando tenga señal.";

export function classifyPhotos(photos: DeliveryPhoto[]) {
  const exhausted = (photo: DeliveryPhoto) => photo.status === "READY_TO_UPLOAD" && photo.attempts >= MAX_PHOTO_ATTEMPTS;
  return {
    uploading: photos.filter((photo) => ["LOCAL_PENDING", "UPLOADING", "READY_TO_UPLOAD"].includes(photo.status) && !exhausted(photo)),
    failed: photos.filter((photo) => photo.status === "FAILED" || photo.status === "CONFLICT" || exhausted(photo)),
    checking: photos.filter((photo) => photo.status === "UPLOADED_QUARANTINE"),
    ready: photos.filter((photo) => photo.status === "AVAILABLE" && photo.fileAttachmentId),
  };
}

async function findDelivery(target: Pick<StoredDelivery, "id" | "idempotencyKey">, backend: DeliveryBackend) {
  return (await backend.all()).find((row) => row.id === target.id && row.idempotencyKey === target.idempotencyKey);
}

export async function sendDelivery(target: Pick<StoredDelivery, "id" | "idempotencyKey">, deps: DeliveryDeps): Promise<SendResult> {
  const record = await findDelivery(target, deps.backend);
  if (!record) return { kind: "gone" };
  if (record.status === "REJECTED") return { kind: "rejected", code: record.errorCode ?? "", message: record.message ?? "" };
  if (record.status !== "PENDING" || !record.data) return { kind: "gone" };

  const keep = async (patch: Partial<StoredDelivery>) => updateDelivery(record, patch, deps.backend);
  const wait = async (message: string, patch: Partial<StoredDelivery> = {}): Promise<SendResult> => {
    await keep({ errorCode: undefined, message, nextRetryAt: undefined, ...patch });
    return { kind: "waiting", message };
  };
  const retry = async (message: string, delayMs?: number): Promise<SendResult> => {
    const attempts = delayMs === undefined ? record.attempts + 1 : record.attempts;
    const delay = delayMs ?? Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
    await keep({ errorCode: undefined, message, attempts, nextRetryAt: deps.now() + delay });
    return { kind: "retry", message };
  };
  const rejected = async (code: string, message: string): Promise<SendResult> => {
    await keep({ status: "REJECTED", errorCode: code, message, nextRetryAt: undefined });
    return { kind: "rejected", code, message };
  };

  if (!deps.online()) return { kind: "waiting", message: DELIVERY_SAVED_OFFLINE_MESSAGE };
  if (await deps.hasUnsentSteps(record.ownerKey, record.tripId)) return wait("Primero se envían los pasos del viaje que quedaron guardados.");

  const photos = await deps.listTripPhotos(record.ownerKey, record.tripId).catch(() => [] as DeliveryPhoto[]);
  const { uploading, failed, checking, ready } = classifyPhotos(photos);
  if (failed.length && !record.skipFailedPhotos) {
    const message = failed.length === 1 ? "Una foto no se pudo subir." : `${failed.length} fotos no se pudieron subir.`;
    await keep({ errorCode: "PHOTOS_FAILED", message, nextRetryAt: undefined });
    return { kind: "waiting", message };
  }
  if (uploading.length) return wait("Se están subiendo las fotos. La entrega sale cuando terminen.");
  if (checking.length) {
    const since = record.waitingSince ?? deps.now();
    const hasEvidence = Boolean(record.data.file) || ready.length > 0;
    if (!hasEvidence || deps.now() - since < PHOTO_CHECK_WAIT_MS) return wait("El servidor está revisando las fotos.", { waitingSince: since });
  }

  const { receiverName, observation, signatureData, file } = record.data;
  const body = new FormData();
  body.set("idempotencyKey", record.idempotencyKey);
  body.set("tripId", record.tripId);
  // El servidor no la acepta con la sesión de otra persona (p. ej. otra pestaña que inició sesión).
  body.set("capturedBy", ownerUserId(record.ownerKey));
  body.set("receiverName", receiverName);
  body.set("observation", observation);
  body.set("signatureData", signatureData);
  if (file) body.set("evidenceFile", file.blob, file.filename);
  body.set("availablePhotoIds", ready.map((photo) => photo.fileAttachmentId).join(","));
  body.set("capturedAt", String(record.capturedAt));
  body.set("deviceNow", String(deps.now()));

  let response: Response;
  try {
    response = await deps.fetch(`/api/t/${record.tenantSlug}/driver/delivery`, { method: "POST", credentials: "same-origin", body });
  } catch {
    return retry("No se pudo conectar. Se intentará de nuevo.");
  }
  const answer = (await response.json().catch(() => null)) as { status?: string; code?: string; message?: string; error?: string } | null;

  if (response.ok && (answer?.status === "ACCEPTED" || answer?.status === "DUPLICATE")) {
    await updateDelivery(record, null, deps.backend);
    // Ya están en el servidor (o se decidió enviar sin ellas): no se quedan en el teléfono.
    for (const photo of photos) await deps.removePhoto(photo.localPhotoId).catch(() => undefined);
    return { kind: "sent" };
  }
  if (response.ok && answer?.status === "REJECTED") return rejected(answer.code ?? "REJECTED", answer.message ?? "El servidor no aceptó la entrega.");
  if (response.ok && answer?.status === "BUSY") return retry(answer.message ?? "Se está enviando.", BUSY_RETRY_MS);
  if (response.status === 401) {
    const message = "Su sesión caducó. Inicie sesión para enviar la entrega.";
    await keep({ errorCode: "SESSION_EXPIRED", message, nextRetryAt: undefined });
    return { kind: "auth", message };
  }
  if (response.status === 409 && answer?.error === "SESSION_MISMATCH") {
    const message = answer.message ?? "La entrega la guardó otra persona: entre con su cuenta para enviarla.";
    await keep({ errorCode: "SESSION_MISMATCH", message, nextRetryAt: undefined });
    return { kind: "auth", message };
  }
  if (response.status === 403 && answer?.error === "ACCESS_DENIED") {
    return rejected("ACCESS_DENIED", "Ya no tiene acceso para enviar esta entrega. Avise a operaciones.");
  }
  if (response.status === 413) return rejected("TOO_LARGE", "El archivo de la entrega es demasiado grande.");
  if (response.status === 400) return rejected("INVALID_PAYLOAD", "El servidor no aceptó los datos de la entrega.");
  if (response.status === 429) return retry("El servidor está ocupado. Se intentará de nuevo.");
  return retry("El servidor no respondió. Se intentará de nuevo.");
}

/** Una pasada por lo pendiente de esta sesión. `force` ignora la espera entre reintentos (volvió la señal). */
export async function syncDeliveries(ownerKey: string, deps: DeliveryDeps, options: { force?: boolean } = {}) {
  await expireDeliveries(deps.backend, deps.now());
  let sent = 0;
  let rejected = 0;
  for (const record of await listDeliveries(ownerKey, deps.backend)) {
    if (record.status !== "PENDING") continue;
    if (!options.force && record.nextRetryAt && record.nextRetryAt > deps.now()) continue;
    const { kind } = await sendDelivery(record, deps);
    if (kind === "sent") sent++;
    if (kind === "rejected") rejected++;
  }
  return { sent, rejected };
}

/** «Volver a intentar» y «Enviar sin esas fotos». */
export async function requeueDelivery(record: StoredDelivery, options: { skipFailedPhotos?: boolean }, backend = indexedDbBackend) {
  await updateDelivery(
    record,
    {
      status: "PENDING",
      attempts: 0,
      nextRetryAt: undefined,
      waitingSince: undefined,
      errorCode: undefined,
      message: undefined,
      skipFailedPhotos: options.skipFailedPhotos ?? record.skipFailedPhotos,
    },
    backend,
  );
}

/** Una sola pestaña envía a la vez. Sin `wait`, si otra está en ello no se hace nada. */
export async function withDeliveryLock<T>(run: () => Promise<T>, options: { wait?: boolean } = {}): Promise<T | undefined> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return run();
  return locks.request("nci-lct-delivery-sync", { ifAvailable: !options.wait }, async (lock) => (lock ? run() : undefined));
}

export type DeliveryCapture = {
  ownerKey: string;
  tenantSlug: string;
  tripId: string;
  tripReference: string;
  formData: FormData;
  /** Fotos que operaciones ya rechazó: no cuentan como evidencia. */
  rejectedFileIds: string[];
};

/** Las mismas reglas que comprueba el servidor, para avisar antes de guardar algo que sería rechazado. */
async function validateCapture(input: DeliveryCapture, photos: DeliveryPhoto[], deps: DeliveryDeps) {
  const receiverName = String(input.formData.get("receiverName") ?? "").trim();
  const observation = String(input.formData.get("observation") ?? "");
  const signatureData = String(input.formData.get("signatureData") ?? "");
  const chosen = input.formData.get("evidenceFile");
  const file = chosen instanceof File && chosen.size > 0 ? chosen : null;

  if (!receiverName) return { error: "Escriba el nombre de quien recibe la carga." };
  if (receiverName.length < 2) return { error: "Escriba el nombre completo de quien recibe la carga." };
  if (!signatureData.startsWith("data:image/png;base64,") || !(await deps.hasInk(signatureData))) {
    return { error: "El receptor debe firmar en el recuadro antes de enviar la evidencia." };
  }
  if (file && !FILE_TYPES.includes(file.type)) return { error: "El archivo debe ser una imagen JPG, PNG, WEBP o un PDF." };
  if (file && file.size > MAX_UPLOAD_BYTES) return { error: `El archivo pesa más de ${formatMegabytes(MAX_UPLOAD_BYTES)}. Elija uno más pequeño.` };
  const usable = photos.some(
    (photo) =>
      photo.mimeType.startsWith("image/") &&
      photo.status !== "FAILED" &&
      photo.status !== "CONFLICT" &&
      !(photo.fileAttachmentId && input.rejectedFileIds.includes(photo.fileAttachmentId)),
  );
  if (!file && !usable) {
    return { error: "Adjunte una fotografía o documento de evidencia, o capture una foto y espere a que diga «Listo»." };
  }
  return {
    data: {
      receiverName,
      observation,
      signatureData,
      // Se copian los bytes: el archivo elegido puede dejar de ser legible al volver a abrir la app.
      ...(file ? { file: { blob: new Blob([await file.arrayBuffer()], { type: file.type }), filename: file.name, mimeType: file.type } } : {}),
    },
  };
}

/**
 * El botón «Registrar evidencia y firma»: guarda primero en el teléfono y luego intenta enviar. Así un corte a mitad
 * del envío no pierde nada ni duplica. `beforeSend` empuja los pasos y las fotos que estén esperando.
 */
export async function registerDelivery(
  input: DeliveryCapture,
  deps: DeliveryDeps,
  beforeSend: () => Promise<unknown> = async () => undefined,
): Promise<{ result: ActionResult; sent: boolean }> {
  const fail = (message: string) => ({ result: actionError(message), sent: false });
  const photos = await deps.listTripPhotos(input.ownerKey, input.tripId).catch(() => [] as DeliveryPhoto[]);
  const checked = await validateCapture(input, photos, deps);
  if (!checked.data) return fail(checked.error);

  const now = deps.now();
  const record: StoredDelivery = {
    id: deliveryId(input.ownerKey, input.tripId),
    ownerKey: input.ownerKey,
    tenantSlug: input.tenantSlug,
    tripId: input.tripId,
    tripReference: input.tripReference,
    idempotencyKey: crypto.randomUUID(),
    status: "PENDING",
    capturedAt: now,
    // No sobrevive a sus fotos, que se borran a los 7 días de tomadas.
    expiresAt: Math.min(now, ...photos.map((photo) => photo.createdAt)) + DELIVERY_TTL_MS,
    data: checked.data,
    attempts: 0,
  };

  let persisted = true;
  let working = deps;
  try {
    const saved = await saveDelivery(record, deps.backend);
    if (saved === "exists") return fail("Ya hay una entrega de este viaje guardada en este teléfono, esperando envío.");
    if (saved === "full") {
      return fail(`Hay ${MAX_QUEUED_DELIVERIES} entregas sin enviar en este teléfono. Envíelas o descártelas antes de registrar otra.`);
    }
  } catch (error) {
    const message = (error as { name?: string } | null)?.name === "QuotaExceededError" ? NO_SPACE : NO_STORAGE;
    if (!deps.online()) return fail(message);
    // Con señal todavía se puede enviar sin guardar.
    persisted = false;
    working = { ...deps, backend: memoryBackend([record]) };
  }

  if (!deps.online()) return { result: actionOk(DELIVERY_SAVED_OFFLINE_MESSAGE), sent: false };

  await beforeSend().catch(() => undefined);
  const outcome = (await withDeliveryLock(() => sendDelivery(record, working), { wait: true })) ?? { kind: "waiting" as const, message: "" };

  if (outcome.kind === "sent" || outcome.kind === "gone") return { result: actionOk(DELIVERY_SENT_MESSAGE), sent: true };
  if (outcome.kind === "rejected") {
    if (FIXABLE.includes(outcome.code) || !persisted) {
      await updateDelivery(record, null, working.backend);
      return fail(outcome.message);
    }
    return fail(`${outcome.message} Lo que capturó sigue guardado en este teléfono.`);
  }
  if (!persisted) return fail(NO_SPACE);
  return { result: actionOk(`${DELIVERY_SAVED_MESSAGE} ${outcome.message}`.trim()), sent: false };
}

/** El servidor decide; aquí solo se evita guardar un recuadro en blanco. Ante la duda, se deja pasar. */
async function canvasHasInk(dataUrl: string): Promise<boolean> {
  try {
    const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return true;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(data.length / 4);
    for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    return countInkPixels(gray) >= SIGNATURE_MIN_INK_PIXELS;
  } catch {
    return true;
  }
}

export const browserDeliveryDeps: DeliveryDeps = {
  backend: indexedDbBackend,
  listTripPhotos: listPhotosForTrip,
  removePhoto,
  hasUnsentSteps: async (ownerKey, tripId) =>
    (await getPendingCommandsForOwner(ownerKey)).some((record) => isUnsentTransition(record, tripId)),
  // Con mala señal una petición colgada no retiene el turno para siempre; si el servidor la terminó, el reintento lo sabe.
  fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout?.(SEND_TIMEOUT_MS) }),
  hasInk: canvasHasInk,
  online: () => navigator.onLine,
  now: () => Date.now(),
};
