"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createCoalescer } from "@/lib/offline/coalesce";
import { useOfflineQueue } from "@/lib/offline/hooks";
import { computeOwnerKey } from "@/lib/offline/db";
import { listDeliveries, updateDelivery, type StoredDelivery } from "@/lib/offline/delivery-store";
import {
  browserDeliveryDeps,
  registerDelivery,
  requeueDelivery,
  syncDeliveries,
  withDeliveryLock,
  type DeliveryCapture,
} from "@/lib/offline/delivery-sync";
import { forgetOtherPeople } from "@/lib/offline/device-data";
import { purgeExpiredPhotos } from "@/lib/offline/photo-store";
import { periodicCleanup } from "@/lib/offline/queue";
import type { QueueOwner } from "@/lib/offline/queue";
import type { OfflineCommandPayload } from "@/lib/offline/protocol";
import { listPhotosForTrip } from "@/lib/offline/photo-store";
import { retryPhotoUpload, runPhotoSyncCycle } from "@/lib/offline/photo-sync-engine";
import type { ActionResult } from "@/lib/server/action-result";

export type PhotoSyncState = {
  syncing: boolean;
  lastResult: { uploaded: number; failed: number; pending: number } | null;
};

type OfflineContextValue = ReturnType<typeof useOfflineQueue> & {
  photoSync: PhotoSyncState;
  syncPhotos: () => Promise<void>;
  /** Entregas guardadas en el teléfono y avisos de las que se borraron (ADR-093). */
  deliveries: StoredDelivery[];
  submitDelivery: (capture: Omit<DeliveryCapture, "ownerKey" | "tenantSlug">) => Promise<ActionResult>;
  syncDeliveries: (options?: { force?: boolean }) => Promise<void>;
  retryDelivery: (delivery: StoredDelivery, options?: { skipFailedPhotos?: boolean }) => Promise<void>;
  discardDelivery: (delivery: StoredDelivery) => Promise<void>;
};

const OfflineContext = createContext<OfflineContextValue | null>(null);

/**
 * Provider por conductor. Se monta en la ruta del driver y mantiene:
 * - snapshot reactivo de la cola por owner (aislada por sesión).
 * - reintento automático al recuperar conectividad y cada 45 s.
 * - sincronización de fotos offline cada 30 s.
 * - entregas guardadas sin señal (ADR-093): salen después de los pasos y las fotos.
 * - limpieza periódica de comandos SYNCED antiguos.
 */
export function OfflineProvider({ owner, children }: { owner: QueueOwner; children: ReactNode }) {
  const queue = useOfflineQueue(owner);
  const sync = queue.sync;

  const [photoSync, setPhotoSync] = useState<PhotoSyncState>({ syncing: false, lastResult: null });
  const [runPhotoSync] = useState(createCoalescer);

  const syncPhotos = useCallback(
    () =>
      runPhotoSync(async () => {
        setPhotoSync((prev) => ({ ...prev, syncing: true }));
        try {
          const result = await runPhotoSyncCycle(owner);
          setPhotoSync({ syncing: false, lastResult: result });
        } catch {
          setPhotoSync((prev) => ({ ...prev, syncing: false }));
        }
      }),
    [owner, runPhotoSync],
  );

  const router = useRouter();

  const ownerKey = computeOwnerKey(owner);
  const [deliveries, setDeliveries] = useState<StoredDelivery[]>([]);
  const refreshDeliveries = useCallback(async () => {
    setDeliveries(await listDeliveries(ownerKey).catch(() => []));
  }, [ownerKey]);

  const sendDeliveries = useCallback(
    async (options: { force?: boolean } = {}) => {
      try {
        const outcome = await withDeliveryLock(() => syncDeliveries(ownerKey, browserDeliveryDeps, options));
        // Con un rechazo también: el viaje cambió en el servidor (cancelado o reasignado) y la lista quedó vieja.
        if (outcome?.sent || outcome?.rejected) router.refresh();
      } catch {
        // Sin IndexedDB no hay entregas guardadas que enviar.
      }
      await refreshDeliveries();
    },
    [ownerKey, refreshDeliveries, router],
  );

  const submitDelivery = useCallback<OfflineContextValue["submitDelivery"]>(
    async (capture) => {
      const { result, sent } = await registerDelivery(
        { ...capture, ownerKey, tenantSlug: owner.tenantSlug },
        browserDeliveryDeps,
        async () => {
          await sync();
          await syncPhotos();
        },
      );
      await refreshDeliveries();
      if (sent) router.refresh();
      return result;
    },
    [owner.tenantSlug, ownerKey, refreshDeliveries, router, sync, syncPhotos],
  );

  const retryDelivery = useCallback<OfflineContextValue["retryDelivery"]>(
    async (delivery, options = {}) => {
      if (!options.skipFailedPhotos) {
        // «Volver a intentar» también vuelve a subir las fotos que fallaron.
        for (const photo of await listPhotosForTrip(delivery.ownerKey, delivery.tripId)) {
          if (photo.status === "FAILED" || (photo.status === "READY_TO_UPLOAD" && photo.attempts > 0)) await retryPhotoUpload(photo.localPhotoId);
        }
      }
      await requeueDelivery(delivery, options);
      await refreshDeliveries();
      await syncPhotos();
      await sendDeliveries({ force: true });
    },
    [refreshDeliveries, sendDeliveries, syncPhotos],
  );

  const discardDelivery = useCallback<OfflineContextValue["discardDelivery"]>(
    async (delivery) => {
      await updateDelivery(delivery, null);
      await refreshDeliveries();
    },
    [refreshDeliveries],
  );

  useEffect(() => {
    // Privacidad (ADR-012/066, SEG-09): las fotos de más de 7 días no se quedan en el teléfono.
    void purgeExpiredPhotos();
    // Ni las firmas y fotos de quien usó antes este teléfono (ADR-093).
    void forgetOtherPeople(owner.userId)
      .catch(() => undefined)
      .then(refreshDeliveries);
    const trigger = (force = false) => {
      // Lo enviado en segundo plano (al volver la señal) cambia los viajes: se vuelven a pedir.
      const steps = sync().then((outcome) => {
        if (outcome.synced > 0) router.refresh();
      });
      // La entrega va detrás: necesita que los pasos del viaje y las fotos ya estén en el servidor.
      void Promise.allSettled([steps, syncPhotos()]).then(() => sendDeliveries({ force }));
    };
    const onOnline = () => trigger(true);
    window.addEventListener("online", onOnline);
    // Otra pestaña pudo guardar o enviar algo: al volver a esta se relee, no se espera al próximo reintento.
    const onVisible = () => {
      if (document.visibilityState === "visible") trigger();
    };
    document.addEventListener("visibilitychange", onVisible);
    trigger();
    const interval = window.setInterval(() => trigger(), 45_000);
    const photoInterval = window.setInterval(() => { void syncPhotos().then(() => sendDeliveries()); }, 30_000);
    const cleanupInterval = window.setInterval(() => {
      void periodicCleanup(owner);
      void purgeExpiredPhotos();
    }, 5 * 60_000);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
      window.clearInterval(photoInterval);
      window.clearInterval(cleanupInterval);
    };
  }, [owner, router, sync, syncPhotos, sendDeliveries, refreshDeliveries]);

  const value: OfflineContextValue = {
    ...queue,
    photoSync,
    syncPhotos,
    deliveries,
    submitDelivery,
    syncDeliveries: sendDeliveries,
    retryDelivery,
    discardDelivery,
  };

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOfflineContext() {
  const context = useContext(OfflineContext);
  if (!context) {
    throw new Error("useOfflineContext debe usarse dentro de OfflineProvider.");
  }
  return context;
}

export function useEnqueueCommand() {
  const { enqueue, sync } = useOfflineContext();
  return useCallback(
    async (payload: OfflineCommandPayload, meta?: { tripReference?: string }) => {
      const record = await enqueue(payload, meta);
      void sync();
      return record;
    },
    [enqueue, sync],
  );
}
