"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ban, CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { useOptionalGenericOffline } from "@/components/offline/generic-offline-provider";
import type { SyncLocalRecord } from "@/lib/offline/generic-db";

const reasons: Record<string, string> = {
  DUPLICATE_CODE: "Ya existe un registro con ese código. Descarte esta acción y créela de nuevo con otro código.",
  INVALID_PAYLOAD: "Algún dato no es válido (vacío o demasiado largo). Descarte esta acción y vuelva a registrarla.",
  ACCESS_DENIED: "Su rol no permite esta acción.",
  RESOURCE_NOT_FOUND: "El registro ya no existe.",
  UNKNOWN_ACTION: "Esta versión de la aplicación ya no admite la acción.",
  PAYLOAD_TAMPERED: "El contenido de la acción cambió y no se aceptó.",
  SESSION_EXPIRED: "Su sesión caducó. Vuelva a iniciar sesión.",
  NETWORK_ERROR: "Sin conexión con el servidor. Se reintentará.",
  RATE_LIMITED: "Servidor ocupado. Se reintentará.",
};

function statusText(record: SyncLocalRecord) {
  if (record.lastErrorCode) return reasons[record.lastErrorCode] ?? "Error temporal. Se reintentará.";
  return "Pendiente de enviar.";
}

/**
 * Indicador de la cola de oficina en la barra superior (ADR-066, COD-07). Al pulsarlo muestra cada acción, por qué
 * no se ha enviado y deja descartar las que el servidor rechazó. Fuera de un tenant no dibuja nada.
 */
export function OfflineQueueBadge() {
  const ctx = useOptionalGenericOffline();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const visible = (ctx?.records ?? []).filter((record) => record.status !== "SYNCED" && record.status !== "DISCARDED");
  const rejected = visible.filter((record) => record.status === "REJECTED").length;
  const pending = visible.length - rejected;
  const showPanel = open && visible.length > 0;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (showPanel && dialog && !dialog.open) dialog.showModal();
  }, [showPanel]);

  if (!ctx) return null;
  const { online, syncing, sync, discard } = ctx;
  if (online && visible.length === 0) return null;

  const parts: string[] = [];
  if (!online) parts.push("Sin conexión");
  if (rejected > 0) parts.push(`${rejected} ${rejected === 1 ? "acción rechazada" : "acciones rechazadas"}`);
  if (pending > 0) parts.push(`${pending} por sincronizar`);

  return (
    <>
      <button
        className="inline-flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs font-medium text-warning-foreground transition-colors hover:bg-warning/20"
        onClick={() => (visible.length ? setOpen(true) : void sync())}
        type="button"
      >
        {syncing ? (
          <RefreshCw aria-hidden className="size-3.5 animate-spin" />
        ) : rejected > 0 ? (
          <TriangleAlert aria-hidden className="size-3.5" />
        ) : (
          <CloudOff aria-hidden className="size-3.5" />
        )}
        <span>{parts.join(" · ")}</span>
      </button>

      {showPanel
        ? createPortal(
            <dialog
              aria-label="Acciones sin conexión"
              className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-4 text-foreground shadow-lg backdrop:bg-nav/60"
              onClose={() => setOpen(false)}
              ref={dialogRef}
            >
              <h2 className="text-base font-bold">Acciones sin conexión</h2>
              <ul className="mt-3 grid max-h-[60vh] gap-2 overflow-y-auto">
                {visible.map((record) => (
                  <li className="rounded-lg border border-border p-3" key={record.localId}>
                    <p className="text-sm font-semibold">{record.label ?? record.actionId}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{statusText(record)}</p>
                    {record.status === "REJECTED" ? (
                      <button
                        className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted"
                        onClick={() => void discard(record)}
                        type="button"
                      >
                        <Ban aria-hidden className="size-3.5" />
                        Descartar
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex justify-end gap-2">
                {pending > 0 ? (
                  <button
                    className="min-h-10 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
                    disabled={syncing || !online}
                    onClick={() => void sync()}
                    type="button"
                  >
                    Sincronizar ahora
                  </button>
                ) : null}
                <button
                  className="min-h-10 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted"
                  onClick={() => setOpen(false)}
                  type="button"
                >
                  Cerrar
                </button>
              </div>
            </dialog>,
            document.body,
          )
        : null}
    </>
  );
}
