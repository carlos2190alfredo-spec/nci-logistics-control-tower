"use client";

import { LogOut } from "lucide-react";
import { DeviceLogout } from "@/components/offline/device-logout";
import { useOptionalGenericOffline } from "@/components/offline/generic-offline-provider";
import { devicePrefix } from "@/lib/offline/device-data";
import { logoutAction } from "@/lib/server/actions";

const className =
  "inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted";

/** «Salir» de las pantallas de oficina y portal. Fuera de un tenant (plataforma) no hay colas que limpiar. */
export function ShellLogout() {
  const offline = useOptionalGenericOffline();
  if (offline) return <DeviceLogout buttonClassName={className} onSync={offline.sync} ownerPrefix={devicePrefix(offline.owner)} />;
  return (
    <form action={logoutAction}>
      <button className={className} type="submit">
        <LogOut aria-hidden className="size-4" />
        Salir
      </button>
    </form>
  );
}
