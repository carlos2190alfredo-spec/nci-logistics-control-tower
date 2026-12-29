"use client";

import { LogOut } from "lucide-react";
import { DeviceLogout } from "@/components/offline/device-logout";
import { useOptionalGenericOffline } from "@/components/offline/generic-offline-provider";
import { devicePrefix } from "@/lib/offline/device-data";
import { logoutAction } from "@/lib/server/actions";

const className =
  "inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted";

/**
 * «Salir» de las pantallas de oficina, portal y las del conductor sin cola propia (Avisos). Fuera de un tenant
 * (plataforma) no hay colas que limpiar. `sync={false}` cuando la pantalla no puede enviar lo del conductor.
 */
export function ShellLogout({ buttonClassName = className, sync = true }: { buttonClassName?: string; sync?: boolean }) {
  const offline = useOptionalGenericOffline();
  if (offline) {
    return <DeviceLogout buttonClassName={buttonClassName} onSync={sync ? offline.sync : undefined} ownerPrefix={devicePrefix(offline.owner)} />;
  }
  return (
    <form action={logoutAction}>
      <button className={buttonClassName} type="submit">
        <LogOut aria-hidden className="size-4" />
        Salir
      </button>
    </form>
  );
}
