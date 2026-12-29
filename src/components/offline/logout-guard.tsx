"use client";

import { DeviceLogout } from "@/components/offline/device-logout";
import { useOfflineContext } from "@/components/offline/offline-provider";
import type { QueueOwner } from "@/lib/offline/queue";
import { devicePrefix } from "@/lib/offline/device-data";

/** «Salir» de la app del conductor: avisa de lo que no se ha enviado y deja el teléfono limpio (ADR-066). */
export function LogoutGuard({ owner }: { owner: QueueOwner }) {
  const { sync, syncPhotos, syncDeliveries } = useOfflineContext();
  return (
    <DeviceLogout
      buttonClassName="inline-flex min-h-10 items-center gap-2 rounded-lg border border-nav-border px-3 text-sm font-semibold text-nav-foreground transition-colors hover:bg-nav-surface"
      onSync={async () => {
        await sync();
        await syncPhotos();
        await syncDeliveries({ force: true });
      }}
      ownerPrefix={devicePrefix(owner)}
    />
  );
}
