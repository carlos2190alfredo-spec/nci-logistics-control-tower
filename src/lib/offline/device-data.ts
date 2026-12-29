"use client";

import { COMMAND_STORE, DB_NAME, DB_VERSION } from "@/lib/offline/db";
import { forgetOtherUsersDeliveries, removeDeliveriesMatching } from "@/lib/offline/delivery-store";
import { clearDriverView } from "@/lib/offline/driver-view";
import { SYNC_DB_NAME, SYNC_DB_VERSION, SYNC_STORE } from "@/lib/offline/generic-db";
import { removeOwnerPhotosMatching } from "@/lib/offline/photo-store";

/**
 * Lo que una sesión deja en el dispositivo (ADR-066, SEG-09): las dos colas, las fotos, las entregas sin enviar
 * (ADR-093) y la copia de viajes del conductor (ADR-071). Las colas y fotos se identifican por
 * `userId::tenantId`; las colas y fotos del conductor añaden `::driverId`.
 */

export function devicePrefix(owner: { userId: string; tenantId: string }) {
  return `${owner.userId}::${owner.tenantId}`;
}

export function belongsTo(ownerKey: string, prefix: string) {
  return ownerKey === prefix || ownerKey.startsWith(`${prefix}::`);
}

type QueueRecord = { ownerKey: string; status: string };

/** Acciones que la persona todavía puede perder: sin enviar, o rechazadas que aún no ha visto y descartado. */
const OUTSTANDING = ["PENDING", "SYNCING", "RETRYABLE_ERROR", "CONFLICT", "REJECTED"];

/** Recorre una cola existente; si la base o el almacén no existen todavía, no crea nada y devuelve `[]`. */
async function visit(database: string, version: number, store: string, prefix: string, remove: boolean): Promise<QueueRecord[]> {
  const existing = typeof indexedDB.databases === "function" ? await indexedDB.databases() : null;
  if (existing && !existing.some((item) => item.name === database)) return [];
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(database, version);
    // Sin `databases()` la apertura podría crear la base vacía: se aborta para no dejarla sin sus almacenes.
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const db = open.result;
      const found: QueueRecord[] = [];
      const tx = db.transaction(store, remove ? "readwrite" : "readonly");
      const cursor = tx.objectStore(store).openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        const record = current.value as QueueRecord;
        if (belongsTo(record.ownerKey, prefix)) {
          found.push(record);
          if (remove) current.delete();
        }
        current.continue();
      };
      tx.oncomplete = () => {
        db.close();
        resolve(found);
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    };
  });
}

export async function countOutstandingActions(prefix: string): Promise<number> {
  const records = [
    ...(await visit(DB_NAME, DB_VERSION, COMMAND_STORE, prefix, false)),
    ...(await visit(SYNC_DB_NAME, SYNC_DB_VERSION, SYNC_STORE, prefix, false)),
  ];
  return records.filter((record) => OUTSTANDING.includes(record.status)).length;
}

/** Borra colas, fotos, entregas y la copia de viajes de la sesión que sale. */
export async function purgeDeviceData(prefix: string) {
  clearDriverView();
  await visit(DB_NAME, DB_VERSION, COMMAND_STORE, prefix, true);
  await visit(SYNC_DB_NAME, SYNC_DB_VERSION, SYNC_STORE, prefix, true);
  await removeOwnerPhotosMatching((ownerKey) => belongsTo(ownerKey, prefix));
  await removeDeliveriesMatching((ownerKey) => belongsTo(ownerKey, prefix));
}

/**
 * Entró otra persona en este teléfono (ADR-093): las firmas, los nombres y las fotos de terceros que dejó la anterior
 * no se quedan. De sus entregas sin enviar queda solo el aviso de que se borraron.
 */
export async function forgetOtherPeople(userId: string) {
  await forgetOtherUsersDeliveries(userId);
  await removeOwnerPhotosMatching((ownerKey) => !ownerKey.startsWith(`${userId}::`));
}
