/**
 * Entregas guardadas en el teléfono mientras no hay señal (ADR-093): una por viaje y sesión, hasta que el servidor la
 * acepta. Llevan la firma y el nombre de un tercero, así que se borran al enviarse, al cerrar sesión, al entrar otra
 * persona y a los 7 días. Lo que se borra sin haberse enviado deja un aviso sin datos personales.
 */
export const DELIVERY_DB_NAME = "nci-lct-deliveries";
export const DELIVERY_DB_VERSION = 1;
export const DELIVERY_STORE = "deliveries";
export const DELIVERY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Entregas sin resolver que caben a la vez en un teléfono. */
export const MAX_QUEUED_DELIVERIES = 10;
/** Cuánto se conserva un aviso de «se borró sin enviarse» si nadie lo cierra. */
const NOTICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** `EXPIRED` y `REMOVED` son solo avisos: ya no guardan nada de la entrega. */
export type DeliveryStatus = "PENDING" | "REJECTED" | "EXPIRED" | "REMOVED";

export type DeliveryData = {
  receiverName: string;
  observation: string;
  signatureData: string;
  file?: { blob: Blob; filename: string; mimeType: string };
};

export type StoredDelivery = {
  /** `ownerKey::tripId`: dos pestañas no pueden guardar dos entregas del mismo viaje. */
  id: string;
  ownerKey: string;
  tenantSlug: string;
  tripId: string;
  tripReference: string;
  idempotencyKey: string;
  status: DeliveryStatus;
  capturedAt: number;
  expiresAt: number;
  data?: DeliveryData;
  attempts: number;
  nextRetryAt?: number;
  /** Desde cuándo se espera a que el servidor termine de revisar las fotos. */
  waitingSince?: number;
  errorCode?: string;
  message?: string;
  /** El conductor decidió enviarla sin las fotos que no se pudieron subir. */
  skipFailedPhotos?: boolean;
};

export type SaveResult = "saved" | "exists" | "full";

export const deliveryId = (ownerKey: string, tripId: string) => `${ownerKey}::${tripId}`;

/** ¿Todavía guarda una entrega que la persona puede perder? */
export const holdsData = (record: StoredDelivery) => record.status === "PENDING" || record.status === "REJECTED";

/** El aviso que queda al borrar: viaje y fecha, sin receptor, firma, nota ni archivo. */
export function toNotice(record: StoredDelivery, status: "EXPIRED" | "REMOVED", now: number): StoredDelivery {
  const { id, ownerKey, tenantSlug, tripId, tripReference, idempotencyKey, capturedAt } = record;
  return { id, ownerKey, tenantSlug, tripId, tripReference, idempotencyKey, capturedAt, status, expiresAt: now + NOTICE_TTL_MS, attempts: 0 };
}

export function ownerUserId(ownerKey: string) {
  return ownerKey.split("::")[0];
}

/**
 * Almacén mínimo: `change` lee y escribe dentro de una sola transacción, que es lo que impide que dos pestañas se
 * pisen. `decide` devuelve el registro a guardar, `null` para borrar o `undefined` para no tocar nada.
 */
export type DeliveryBackend = {
  all(): Promise<StoredDelivery[]>;
  change(id: string, decide: (current: StoredDelivery | undefined, all: StoredDelivery[]) => StoredDelivery | null | undefined): Promise<void>;
};

export function memoryBackend(initial: StoredDelivery[] = []): DeliveryBackend {
  const rows = new Map(initial.map((row) => [row.id, row]));
  return {
    all: async () => [...rows.values()],
    change: async (id, decide) => {
      const next = decide(rows.get(id), [...rows.values()]);
      if (next === null) rows.delete(id);
      else if (next) rows.set(id, next);
    },
  };
}

function openDeliveryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DELIVERY_DB_NAME, DELIVERY_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DELIVERY_STORE)) db.createObjectStore(DELIVERY_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

export const indexedDbBackend: DeliveryBackend = {
  async all() {
    const db = await openDeliveryDb();
    try {
      return await new Promise<StoredDelivery[]>((resolve, reject) => {
        const request = db.transaction(DELIVERY_STORE, "readonly").objectStore(DELIVERY_STORE).getAll();
        request.onsuccess = () => resolve(request.result as StoredDelivery[]);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  },
  async change(id, decide) {
    const db = await openDeliveryDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(DELIVERY_STORE, "readwrite");
        const store = tx.objectStore(DELIVERY_STORE);
        const request = store.getAll();
        request.onsuccess = () => {
          const rows = request.result as StoredDelivery[];
          const next = decide(rows.find((row) => row.id === id), rows);
          if (next === null) store.delete(id);
          else if (next) store.put(next);
        };
        tx.oncomplete = () => resolve();
        // Sin espacio en el teléfono la transacción se aborta con `QuotaExceededError`.
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  },
};

/** Guarda una entrega nueva. No reemplaza una que ya está esperando envío. */
export async function saveDelivery(record: StoredDelivery, backend = indexedDbBackend): Promise<SaveResult> {
  let result: SaveResult = "saved";
  await backend.change(record.id, (current, all) => {
    if (current?.status === "PENDING") {
      result = "exists";
      return undefined;
    }
    const unresolved = all.filter((row) => row.ownerKey === record.ownerKey && row.id !== record.id && holdsData(row));
    if (unresolved.length >= MAX_QUEUED_DELIVERIES) {
      result = "full";
      return undefined;
    }
    return record;
  });
  return result;
}

export async function listDeliveries(ownerKey: string, backend = indexedDbBackend): Promise<StoredDelivery[]> {
  const rows = await backend.all();
  return rows.filter((row) => row.ownerKey === ownerKey).sort((a, b) => a.capturedAt - b.capturedAt);
}

/** Cambia o borra (`null`) un registro, solo si sigue siendo el mismo envío: una captura nueva no se toca. */
export async function updateDelivery(
  record: Pick<StoredDelivery, "id" | "idempotencyKey">,
  patch: Partial<StoredDelivery> | null,
  backend = indexedDbBackend,
) {
  await backend.change(record.id, (current) => {
    if (!current || current.idempotencyKey !== record.idempotencyKey) return undefined;
    return patch === null ? null : { ...current, ...patch };
  });
}

async function rewrite(
  matches: (record: StoredDelivery) => boolean,
  replace: (record: StoredDelivery) => StoredDelivery | null,
  backend: DeliveryBackend,
) {
  let count = 0;
  for (const found of (await backend.all()).filter(matches)) {
    await backend.change(found.id, (current) => {
      if (!current || !matches(current)) return undefined;
      count++;
      return replace(current);
    });
  }
  return count;
}

/** Cierre de sesión: no queda nada de quien sale, ni avisos. */
export function removeDeliveriesMatching(matches: (ownerKey: string) => boolean, backend = indexedDbBackend) {
  return rewrite((record) => matches(record.ownerKey), () => null, backend);
}

/** Entró otra persona: los datos de las entregas ajenas se borran y queda el aviso para su dueño. */
export function forgetOtherUsersDeliveries(userId: string, backend = indexedDbBackend, now = Date.now()) {
  return rewrite(
    (record) => holdsData(record) && ownerUserId(record.ownerKey) !== userId,
    (record) => toNotice(record, "REMOVED", now),
    backend,
  );
}

/** A los 7 días la firma no se queda en el teléfono; los avisos viejos también se van. */
export async function expireDeliveries(backend = indexedDbBackend, now = Date.now()) {
  await rewrite((record) => !holdsData(record) && record.expiresAt <= now, () => null, backend);
  await rewrite((record) => holdsData(record) && record.expiresAt <= now, (record) => toNotice(record, "EXPIRED", now), backend);
}

/** Entregas de la sesión `userId::tenantId` que solo existen en este teléfono. */
export async function countUnsentDeliveries(prefix: string, backend = indexedDbBackend) {
  const rows = await backend.all();
  return rows.filter((row) => row.ownerKey.startsWith(`${prefix}::`) && holdsData(row)).length;
}
